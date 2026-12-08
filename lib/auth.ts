import bcrypt from "bcryptjs";
import crypto from "crypto";
import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { connectDB } from "./mongodb";
import { Session, User, type IUser } from "./models";
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from "./constants";
import { isAuthEnabled, PAUSED_USER_ID } from "./auth/config";

export { SESSION_COOKIE, SESSION_TTL_SECONDS } from "./constants";

const BCRYPT_ROUNDS = 12;

/** Public shape of a user — never includes passwordHash. */
export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: string;
};

export function toSessionUser(u: IUser): SessionUser {
  return { id: String(u._id), name: u.name, email: u.email, role: u.role };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

function sha256Hex(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Create a session for a user. Returns the RAW token — the only time it
 * exists in plain text. The caller must put it in the HttpOnly cookie
 * and never log or store it. Only the SHA-256 hash is kept in MongoDB.
 */
export async function createSession(
  userId: string,
  meta?: { userAgent?: string; ip?: string }
): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await Session.create({
    userId,
    tokenHash: sha256Hex(token),
    expiresAt,
    userAgent: meta?.userAgent,
    ip: meta?.ip,
  });
  return { token, expiresAt };
}

/** Delete one session by its raw token (logout). */
export async function deleteSessionByToken(token: string): Promise<void> {
  await Session.deleteOne({ tokenHash: sha256Hex(token) });
}

/**
 * Resolve the current user from the request's session cookie.
 *
 * PAUSED (AUTH_ENABLED !== "true", per user request 2026-12-08): returns
 * a synthetic Admin immediately, without touching the DB — the app
 * behaves like the old no-auth live version: everyone can do everything
 * (archive/delete/import/export), because requireUser/requireAdmin both
 * pass for this user. This is the ONE place data-route guards are
 * bypassed; every API route reaches it through getAuth, so there is no
 * scattered bypass logic.
 *
 * ENABLED: returns null when there is no cookie, the token is unknown,
 * the session expired, or the user is deactivated. Expired sessions are
 * removed opportunistically (the TTL index removes them anyway).
 */
export async function getAuth(req: NextRequest): Promise<SessionUser | null> {
  if (!isAuthEnabled()) {
    return { id: PAUSED_USER_ID, name: "Admin", email: "", role: "Admin" };
  }
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const session = await Session.findOne({ tokenHash: sha256Hex(token) }).lean();
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      await Session.deleteOne({ _id: session._id }).catch(() => undefined);
      return null;
    }
    const user = await User.findById(session.userId).lean();
    if (!user || !user.isActive) return null;
    return toSessionUser(user as unknown as IUser);
  } catch (e) {
    console.error("[Auth] session lookup failed:", e);
    return null;
  }
}

/** Cookie options for the session cookie. Secure is on in production only
 *  (local dev over plain http would otherwise drop the cookie). */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}

/** Set the session cookie on a response (used by login / setup). */
export function setSessionCookie(token: string): void {
  cookies().set(SESSION_COOKIE, token, sessionCookieOptions());
}

/** Clear the session cookie (used by logout). */
export function clearSessionCookie(): void {
  cookies().set(SESSION_COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
}

/** Best-effort client IP for rate limiting and session records. */
export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "unknown";
}

// ---------------------------------------------------------------------------
// Login rate limiting — in-memory, per IP: 5 failed attempts per 15 min.
// LIMITATION (documented): this is per server instance. On serverless
// (Vercel) each instance keeps its own counter, so a distributed attacker
// gets 5 attempts per instance. That is acceptable for a 2-person team
// tool; a shared store (Upstash/Redis) would be needed for strict global
// limiting. The limit still stops casual brute force on any one instance.
// ---------------------------------------------------------------------------
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

type RateEntry = { count: number; resetAt: number };
const loginAttempts = new Map<string, RateEntry>();

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function resetLoginRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

/** How many users exist — used by /setup (only works when this is 0). */
export async function countUsers(): Promise<number> {
  await connectDB();
  return User.countDocuments();
}
