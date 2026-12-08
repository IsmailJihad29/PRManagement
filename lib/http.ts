import { NextResponse } from "next/server";
import type { SessionUser } from "./auth";

/** Shared HTTP helpers for API routes: consistent JSON errors, no leaks. */

export function ok(data: Record<string, unknown>, status = 200) {
  return NextResponse.json({ configured: true, ...data }, { status });
}

export function badRequest(message: string, issues?: unknown) {
  return NextResponse.json(
    { error: message, ...(issues ? { issues } : {}) },
    { status: 400 }
  );
}

export function unauthorized(message = "Please sign in to continue.") {
  return NextResponse.json({ error: message }, { status: 401 });
}

export function forbidden(message = "Your role does not allow this action.") {
  return NextResponse.json({ error: message }, { status: 403 });
}

export function notFound(message = "Not found") {
  return NextResponse.json({ error: message }, { status: 404 });
}

/**
 * Generic 500 — the real error goes to the server log only, never to the
 * client (the old code returned String(e), leaking Mongoose/Atlas text).
 */
export function serverError(e: unknown, context: string) {
  console.error(`[API] ${context}:`, e);
  return NextResponse.json(
    { error: "Something went wrong. Please try again." },
    { status: 500 }
  );
}

/**
 * Mongoose errors with a safe client message: validation failures and bad
 * ObjectIds become 400s with a readable message; everything else is a 500.
 */
export function mongooseError(e: unknown, context: string) {
  if (e && typeof e === "object" && "name" in e) {
    const name = (e as { name: string }).name;
    if (name === "ValidationError") {
      const message = (e as unknown as { message: string }).message || "Validation failed.";
      return NextResponse.json({ error: message }, { status: 400 });
    }
    if (name === "CastError") {
      return NextResponse.json({ error: "Invalid id." }, { status: 400 });
    }
    if (name === "MongoServerError" && (e as { code?: number }).code === 11000) {
      return NextResponse.json(
        { error: "A record with this value already exists." },
        { status: 409 }
      );
    }
  }
  return serverError(e, context);
}

/** Guard: the request must carry a valid session, else 401. */
export function requireUser(user: SessionUser | null): SessionUser | NextResponse {
  if (!user) return unauthorized();
  return user;
}

/** Guard: the user must be an Admin, else 403. */
export function requireAdmin(user: SessionUser): SessionUser | NextResponse {
  if (user.role !== "Admin") return forbidden("Only an Admin can do this.");
  return user;
}

/**
 * Fields a client must NEVER be able to set through a PUT/POST body.
 * Zod schemas strip unknown keys, but this is defence in depth: call it
 * on every update payload before it reaches Mongoose.
 */
const PROTECTED_FIELDS = new Set([
  "_id",
  "createdAt",
  "updatedAt",
  "stageUpdatedAt",
  "archivedAt",
  "actorId",
  "ownerId",
  "passwordHash",
  "role",
  "tokenHash",
  "expiresAt",
  "eventType",
  "requestId",
]);

export function stripProtectedFields<T extends Record<string, unknown>>(body: T): T {
  const out = { ...body };
  for (const f of PROTECTED_FIELDS) delete out[f];
  return out;
}

/** Escape user input before it goes into a MongoDB $regex (ReDoS fix). */
export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Build a case-insensitive "contains" regex from raw user input. */
export function safeSearchRegex(s: string): { $regex: string; $options: string } {
  return { $regex: escapeRegex(s), $options: "i" };
}

/**
 * A follow-up is "due" when its follow-up date falls in [start of today,
 * now + 24h). Overdue items (before start of today) are NOT "due" — they
 * are overdue, a separate count. This is the ONE definition used by both
 * /api/stats and /api/reports (they disagreed before Phase 1).
 * NOTE: startOfToday uses the server's local timezone. The dashboard and
 * reports are used in Asia/Dhaka; full Dhaka-boundary reporting is a
 * Phase 3 reporting-engine concern (blueprint §E4).
 */
export function isFollowUpDue(nextFollowUpDate: Date | string | null | undefined, now = new Date()): boolean {
  if (!nextFollowUpDate) return false;
  const d = new Date(nextFollowUpDate).getTime();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return d >= startOfToday && d < now.getTime() + 24 * 60 * 60 * 1000;
}

export function isFollowUpOverdue(nextFollowUpDate: Date | string | null | undefined, now = new Date()): boolean {
  if (!nextFollowUpDate) return false;
  const d = new Date(nextFollowUpDate).getTime();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return d < startOfToday;
}

/** Escape a CSV cell against spreadsheet formula injection (=, +, -, @). */
export function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  const needsQuote = /["\n,]/.test(s) || /^[=+\-@\t\r]/.test(s);
  const body = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  const escaped = body.replace(/"/g, '""');
  return needsQuote ? `"${escaped}"` : escaped;
}
