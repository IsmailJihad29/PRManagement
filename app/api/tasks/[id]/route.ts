import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Task, logActivity } from "@/lib/models";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const body = await req.json();
    const item = await Task.findByIdAndUpdate(params.id, body, { new: true, runValidators: true });
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (body.done === true) {
      await logActivity({
        action: "Completed task",
        entityType: "task",
        entityId: params.id,
        entityLabel: item.title,
      });
    }
    return NextResponse.json({ configured: true, item });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    await Task.findByIdAndDelete(params.id);
    return NextResponse.json({ configured: true, ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
