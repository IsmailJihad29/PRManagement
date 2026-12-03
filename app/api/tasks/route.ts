import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Task, logActivity } from "@/lib/models";

export const dynamic = "force-dynamic";

// Today — what to do: simple to-do tasks with priority, due date and assignee.
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const done = searchParams.get("done");
    if (done === "true") q.done = true;
    if (done === "false") q.done = false;
    const items = await Task.find(q).sort({ done: 1, dueDate: 1, createdAt: -1 }).lean();
    return NextResponse.json({ configured: true, items });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const body = await req.json();
    if (!body.title) return NextResponse.json({ error: "title is required" }, { status: 400 });
    const item = await Task.create(body);
    await logActivity({
      action: "Created task",
      entityType: "task",
      entityId: String(item._id),
      entityLabel: body.title,
      actor: body.assignedTo || "",
    });
    return NextResponse.json({ configured: true, item }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
