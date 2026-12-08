import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Session, User, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { adminUpdateUserSchema, parseJsonBody, zodIssues } from "@/lib/validation";
import { isAuthEnabled } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

/** Admin-only: change a user's role / active state, or deactivate them. */
// PAUSED: user management is not usable — 403 before any other logic.

// PATCH /api/auth/users/[id] — role and/or isActive.
// An Admin cannot deactivate themselves or change their own role here.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const admin = await getAuth(req);
    if (!admin) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
    if (admin.role !== "Admin") return NextResponse.json({ error: "Only an Admin can do this." }, { status: 403 });
    if (params.id === admin.id) {
      return NextResponse.json({ error: "You cannot change your own role or status." }, { status: 400 });
    }
    const body = await parseJsonBody(req);
    const parsed = adminUpdateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Check the form and try again.", issues: zodIssues(parsed.error) },
        { status: 400 }
      );
    }
    const user = await User.findByIdAndUpdate(params.id, parsed.data, { new: true, runValidators: true });
    if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await logActivity({
      action: `Updated user ${user.name}${parsed.data.role ? ` (role → ${parsed.data.role})` : ""}${parsed.data.isActive === false ? " (deactivated)" : ""}`,
      eventType: "user.updated",
      entityType: "user",
      entityId: String(user._id),
      entityLabel: user.email,
      actorId: admin.id,
      actorName: admin.name,
    });
    return NextResponse.json({
      configured: true,
      user: { id: String(user._id), name: user.name, email: user.email, role: user.role, isActive: user.isActive },
    });
  } catch (e) {
    console.error("[API] /api/auth/users/[id] PATCH:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}

// DELETE /api/auth/users/[id] — deactivate the user (never hard-delete:
// their past activity must stay attributable) and end their sessions.
// An Admin cannot deactivate themselves.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isAuthEnabled()) {
    return NextResponse.json({ error: "Authentication is paused." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const admin = await getAuth(req);
    if (!admin) return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
    if (admin.role !== "Admin") return NextResponse.json({ error: "Only an Admin can do this." }, { status: 403 });
    if (params.id === admin.id) {
      return NextResponse.json({ error: "You cannot deactivate yourself." }, { status: 400 });
    }
    const user = await User.findByIdAndUpdate(params.id, { isActive: false }, { new: true });
    if (!user) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await Session.deleteMany({ userId: params.id });
    await logActivity({
      action: `Deactivated user ${user.name}`,
      eventType: "user.updated",
      entityType: "user",
      entityId: String(user._id),
      entityLabel: user.email,
      actorId: admin.id,
      actorName: admin.name,
    });
    return NextResponse.json({ configured: true, ok: true });
  } catch (e) {
    console.error("[API] /api/auth/users/[id] DELETE:", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
