import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { User, logActivity } from "@/lib/models";
import { getAuth, hashPassword, toSessionUser } from "@/lib/auth";
import { adminCreateUserSchema, parseJsonBody, zodIssues } from "@/lib/validation";
import { isAuthEnabled } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

/** Admin-only user management. Members get 403. */
// PAUSED: user management is not usable — 403 before any other logic.

// GET /api/auth/users — list all users (never includes passwordHash).
export async function GET(req: NextRequest) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
    if (user.role !== "Admin") return NextResponse.json({ error: "Only an Admin can do this." }, { status: 403 });
    const users = await User.find({}).select("-passwordHash").sort({ createdAt: 1 }).lean();
    return NextResponse.json({
      configured: true,
      items: users.map((u) => ({
        id: String(u._id),
        name: u.name,
        email: u.email,
        role: u.role,
        isActive: u.isActive,
        createdAt: u.createdAt,
        lastLoginAt: u.lastLoginAt,
      })),
    });
  } catch (e) {
    console.error("[API] /api/auth/users GET:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

// POST /api/auth/users — Admin creates a user (Admin or Member).
export async function POST(req: NextRequest) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const admin = await getAuth(req);
    if (!admin) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
    if (admin.role !== "Admin") return NextResponse.json({ error: "Only an Admin can do this." }, { status: 403 });
    const body = await parseJsonBody(req);
    const parsed = adminCreateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", issues: zodIssues(parsed.error) },
        { status: 400 }
      );
    }
    const { name, email, password, role } = parsed.data;
    const exists = await User.findOne({ email });
    if (exists) {
      return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
    }
    const created = await User.create({
      name,
      email,
      passwordHash: await hashPassword(password),
      role,
      isActive: true,
    });
    await logActivity({
      action: `Created user ${name} (${role})`,
      eventType: "user.created",
      entityType: "user",
      entityId: String(created._id),
      entityLabel: email,
      actorId: admin.id,
      actorName: admin.name,
    });
    return NextResponse.json({ configured: true, user: toSessionUser(created) }, { status: 201 });
  } catch (e) {
    console.error("[API] /api/auth/users POST:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
