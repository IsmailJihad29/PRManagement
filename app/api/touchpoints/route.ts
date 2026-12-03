import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Touchpoint } from "@/lib/models";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const requisitionId = searchParams.get("requisitionId");
    const due = searchParams.get("due");
    if (requisitionId) q.requisitionId = requisitionId;
    if (due === "true") q.nextFollowUpDate = { $lte: new Date() };
    const items = await Touchpoint.find(q).sort({ nextFollowUpDate: 1, date: -1 }).lean();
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
    if (!body.requisitionId || !body.type) {
      return NextResponse.json({ error: "requisitionId and type are required" }, { status: 400 });
    }
    const item = await Touchpoint.create(body);
    return NextResponse.json({ configured: true, item }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
