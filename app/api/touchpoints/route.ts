import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Touchpoint, logActivity } from "@/lib/models";

export const dynamic = "force-dynamic";

// Communication notes: a note needs a person OR a requisition (or both).
// Relaxed from the old "requisitionId required" rule so person-level
// notes (e.g. "called the HR manager, no requisition yet") also work.
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const requisitionId = searchParams.get("requisitionId");
    const personId = searchParams.get("personId");
    const due = searchParams.get("due");
    if (requisitionId) q.requisitionId = requisitionId;
    if (personId) q.personId = personId;
    if (due === "true") q.nextFollowUpDate = { $lte: new Date() };
    const items = await Touchpoint.find(q).sort({ date: -1, createdAt: -1 }).lean();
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
    if (!body.type) {
      return NextResponse.json({ error: "type is required" }, { status: 400 });
    }
    if (!body.requisitionId && !body.personId) {
      return NextResponse.json(
        { error: "Link the note to a requisition or a person" },
        { status: 400 }
      );
    }
    const item = await Touchpoint.create(body);
    await logActivity({
      action: `Logged ${body.type} note`,
      entityType: "touchpoint",
      entityId: String(item._id),
      details: body.notes || body.outcome || "",
    });
    return NextResponse.json({ configured: true, item }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
