import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { User, logActivity } from "@/lib/models";
import {
  checkLoginRateLimit,
  createSession,
  getClientIp,
  recordFailedLogin,
  resetLoginRateLimit,
  setSessionCookie,
  toSessionUser,
  verifyPassword,
} from "@/lib/auth";
import { loginSchema, zodIssues } from "@/lib/validation";
import { parseJsonBody } from "@/lib/validation";
import { isAuthEnabled } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

// POST /api/auth/login — email + password → session cookie.
// Rate limited: 5 failed attempts per IP per 15 minutes (429 after that).
// PAUSED: login is not usable — 403 before any other logic.
export async function POST(req: NextRequest) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  const ip = getClientIp(req);
  const rate = checkLoginRateLimit(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: `Too many sign-in attempts. Try again in ${Math.ceil(rate.retryAfterSeconds / 60)} minute(s).` },
      { status: 429 }
    );
  }
  try {
    await connectDB();
    const body = await parseJsonBody(req);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid email address and password.", issues: zodIssues(parsed.error) },
        { status: 400 }
      );
    }
    const { email, password } = parsed.data;
    const user = await User.findOne({ email }).select("+passwordHash");
    // Same generic message whether the email or the password is wrong —
    // never reveal which one failed.
    if (!user || !user.isActive) {
      recordFailedLogin(ip);
      return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
    }
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      recordFailedLogin(ip);
      return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401 });
    }
    resetLoginRateLimit(ip);
    const { token } = await createSession(String(user._id), {
      userAgent: req.headers.get("user-agent") || undefined,
      ip,
    });
    user.lastLoginAt = new Date();
    await user.save();
    setSessionCookie(token);
    await logActivity({
      action: `${user.name} signed in`,
      eventType: "auth.login",
      entityType: "user",
      entityId: String(user._id),
      entityLabel: user.email,
      actorId: String(user._id),
      actorName: user.name,
    });
    return NextResponse.json({ configured: true, user: toSessionUser(user) });
  } catch (e) {
    console.error("[API] /api/auth/login:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
