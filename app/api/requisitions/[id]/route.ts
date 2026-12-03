import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate } from "@/lib/models";

export const dynamic = "force-dynamic";

function normalise(body: Record<string, unknown>): Record<string, unknown> {
  const skillsRaw = body.skills;
  const skills = Array.isArray(skillsRaw)
    ? skillsRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof skillsRaw === "string"
      ? skillsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
  return skills === undefined ? { ...body } : { ...body, skills };
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const item = await Requisition.findById(params.id).lean();
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const [people, touchpoints, candidates] = await Promise.all([
      Person.find({ requisitionId: params.id }).sort({ updatedAt: -1 }).lean(),
      Touchpoint.find({ requisitionId: params.id }).sort({ date: -1 }).lean(),
      Candidate.find({ requisitionId: params.id }).sort({ updatedAt: -1 }).lean(),
    ]);
    return NextResponse.json({ configured: true, item, people, touchpoints, candidates });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const item = await Requisition.findByIdAndUpdate(params.id, normalise(await req.json()), { new: true, runValidators: true });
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
    await Promise.all([
      Requisition.findByIdAndDelete(params.id),
      Person.updateMany({ requisitionId: params.id }, { $unset: { requisitionId: "" } }),
      Touchpoint.deleteMany({ requisitionId: params.id }),
      Candidate.updateMany({ requisitionId: params.id }, { $unset: { requisitionId: "" } }),
    ]);
    return NextResponse.json({ configured: true, ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
