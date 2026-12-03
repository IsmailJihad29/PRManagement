import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Person } from "@/lib/models";
import { attachPersonToOpenRequisition } from "@/lib/autoAttach";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const status = searchParams.get("connectionStatus");
    const company = searchParams.get("company");
    const search = searchParams.get("search");
    if (status) q.connectionStatus = status;
    if (company) q.company = company;
    if (search) {
      q.$or = [
        { name: { $regex: search, $options: "i" } },
        { company: { $regex: search, $options: "i" } },
        { role: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }
    const items = await Person.find(q).sort({ updatedAt: -1 }).lean();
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
    if (!body.name || !body.company) {
      return NextResponse.json({ error: "name and company are required" }, { status: 400 });
    }
    const item = await Person.create(body);
    // Auto-attach: if this person was added without a linked requisition
    // and the same company already has requisitions with no contact
    // person, link them to the most recent one.
    let autoAttachedRequisitionId: string | null = null;
    if (!body.requisitionId) {
      autoAttachedRequisitionId = await attachPersonToOpenRequisition(String(item._id), String(body.company));
    }
    return NextResponse.json({ configured: true, item, autoAttachedRequisitionId }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
