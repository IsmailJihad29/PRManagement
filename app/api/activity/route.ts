import { NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Activity } from "@/lib/models";

export const dynamic = "force-dynamic";

// Activity log — who did what, when (newest first).
export async function GET() {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const items = await Activity.find({}).sort({ createdAt: -1 }).limit(100).lean();
    return NextResponse.json({ configured: true, items });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
