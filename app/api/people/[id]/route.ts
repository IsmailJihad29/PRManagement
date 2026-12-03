import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Person, Touchpoint, Requisition } from "@/lib/models";

export const dynamic = "force-dynamic";

// Person detail: the person, their full communication timeline,
// and every requisition they are linked to.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const item = await Person.findById(params.id).lean();
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const [touchpoints, linked, companyRequisitions] = await Promise.all([
      Touchpoint.find({ personId: params.id }).sort({ date: -1, createdAt: -1 }).lean(),
      item.requisitionId ? Requisition.find({ _id: item.requisitionId }).lean() : Promise.resolve([]),
      Requisition.find({ company: item.company }).sort({ updatedAt: -1 }).limit(20).lean(),
    ]);
    return NextResponse.json({ configured: true, item, touchpoints, requisitions: linked, companyRequisitions });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const item = await Person.findByIdAndUpdate(params.id, await req.json(), { new: true, runValidators: true });
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ configured: true, item });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    await Person.findByIdAndDelete(params.id);
    return NextResponse.json({ configured: true, ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
