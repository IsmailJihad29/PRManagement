import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Task, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import {
  badRequest,
  forbidden,
  mongooseError,
  notFound,
  ok,
  stripProtectedFields,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, taskUpdateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const raw = await parseJsonBody(req);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return badRequest("Invalid request body.");
    }
    const parsed = taskUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const before = await Task.findById(params.id).lean();
    if (!before) return notFound();
    const data = { ...parsed.data } as Record<string, unknown>;
    // findByIdAndUpdate bypasses the save hook, so sync done/status/
    // completedAt explicitly here (same rules as lib/models.ts).
    const wantsDone = data.status === "Done" || data.done === true;
    const wantsOpen = data.status === "Open" || data.status === "In Progress" || data.done === false;
    if (wantsDone) {
      data.status = "Done";
      data.done = true;
      if (!before.completedAt) data.completedAt = new Date();
    } else if (wantsOpen) {
      data.status = (data.status as string) || "Open";
      data.done = false;
      data.completedAt = null;
    }
    const item = await Task.findByIdAndUpdate(params.id, data, { new: true, runValidators: true });
    if (!item) return notFound();
    if (wantsDone && !before.done) {
      await logActivity({
        action: `Completed task "${item.title}"`,
        eventType: "task.completed",
        entityType: "task",
        entityId: params.id,
        entityLabel: item.title,
        actorId: user.id,
        actorName: user.name,
      });
    } else if (Object.keys(data).length > 0) {
      await logActivity({
        action: `Updated task "${item.title}"`,
        eventType: "task.updated",
        entityType: "task",
        entityId: params.id,
        entityLabel: item.title,
        actorId: user.id,
        actorName: user.name,
      });
    }
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "PUT /api/tasks/[id]");
  }
}

// DELETE archives instead of hard-deleting (Phase 1 soft delete).
// Admin only.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a task.");
    const item = await Task.findByIdAndUpdate(params.id, { archivedAt: new Date() }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Archived task "${item.title}"`,
      eventType: "task.updated",
      entityType: "task",
      entityId: params.id,
      entityLabel: item.title,
      actorId: user.id,
      actorName: user.name,
    });
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/tasks/[id]");
  }
}
