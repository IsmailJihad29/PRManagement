import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Task, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { forbidden, mongooseError, notFound, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/tasks/[id]/restore — Admin only.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can restore a task.");
    const item = await Task.findByIdAndUpdate(params.id, { archivedAt: null }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Restored task "${item.title}"`,
      eventType: "task.updated",
      entityType: "task",
      entityId: params.id,
      entityLabel: item.title,
      actorId: user.id,
      actorName: user.name,
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "POST /api/tasks/[id]/restore");
  }
}
