import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { User, logActivity } from "@/lib/models";
import { createSession, getClientIp, hashPassword, setSessionCookie, toSessionUser } from "@/lib/auth";
import { parseJsonBody, setupSchema, zodIssues } from "@/lib/validation";
import { isAuthEnabled } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

// GET /api/auth/setup — public: is first-time setup still open?
// (True only while zero users exist.)
// PAUSED: setup is not usable — 403 before any other logic.
export async function GET() {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const count = await User.countDocuments();
    return NextResponse.json({ configured: true, setupNeeded: count === 0 });
  } catch (e) {
    console.error("[API] /api/auth/setup GET:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

// POST /api/auth/setup — one-time first-Admin creation. Works ONLY when
// zero users exist; afterwards it returns 409. There is no default password.
// PAUSED: setup is not usable — 403 before any other logic.
export async function POST(req: NextRequest) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const existing = await User.countDocuments();
    if (existing > 0) {
      return NextResponse.json(
        { error: "Setup is already complete. Sign in instead." },
        { status: 409 }
      );
    }
    const body = await parseJsonBody(req);
    const parsed = setupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", issues: zodIssues(parsed.error) },
        { status: 400 }
      );
    }
    const { name, email, password } = parsed.data;
    const user = await User.create({
      name,
      email,
      passwordHash: await hashPassword(password),
      role: "Admin",
      isActive: true,
      lastLoginAt: new Date(),
    });
    const { token } = await createSession(String(user._id), {
      userAgent: req.headers.get("user-agent") || undefined,
      ip: getClientIp(req),
    });
    setSessionCookie(token);
    await logActivity({
      action: `Created the first Admin account (${name})`,
      eventType: "user.created",
      entityType: "user",
      entityId: String(user._id),
      entityLabel: email,
      actorId: String(user._id),
      actorName: name,
    });
    return NextResponse.json({ configured: true, user: toSessionUser(user) }, { status: 201 });
  } catch (e) {
    console.error("[API] /api/auth/setup:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
