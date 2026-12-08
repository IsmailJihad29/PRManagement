import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Task, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import {
  badRequest,
  mongooseError,
  ok,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, taskCreateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Today — what to do: simple to-do tasks with priority, due date and assignee.
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "true" && user.role === "Admin";
    const q: Record<string, unknown> = includeArchived ? {} : notArchivedFilter();
    const done = searchParams.get("done");
    if (done === "true") q.done = true;
    if (done === "false") q.done = false;
    const status = searchParams.get("status");
    if (status) q.status = status;
    const items = await Task.find(q).sort({ done: 1, dueDate: 1, createdAt: -1 }).lean();
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/tasks");
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = taskCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const data = parsed.data;
    // Keep `done` and `status` in sync at creation (see models.ts hook).
    const status = data.status || (data.done ? "Done" : "Open");
    const item = await Task.create({
      ...data,
      status,
      done: status === "Done",
      completedAt: status === "Done" ? new Date() : undefined,
      ownerId: user.id,
    });
    await logActivity({
      action: `Created task "${data.title}"`,
      eventType: "task.created",
      entityType: "task",
      entityId: String(item._id),
      entityLabel: data.title,
      actorId: user.id,
      actorName: user.name,
    });
    return ok({ item }, 201);
  } catch (e) {
    return mongooseError(e, "POST /api/tasks");
  }
}
