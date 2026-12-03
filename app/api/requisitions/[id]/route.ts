import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate, logActivity } from "@/lib/models";
import { companyNameRegex } from "@/lib/autoAttach";

export const dynamic = "force-dynamic";

function normalise(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  const skillsRaw = body.skills;
  const skills = Array.isArray(skillsRaw)
    ? skillsRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof skillsRaw === "string"
      ? skillsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
  if (skills !== undefined) out.skills = skills;
  const tagsRaw = body.tags;
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof tagsRaw === "string"
      ? tagsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
  if (tags !== undefined) out.tags = tags;
  // Empty date/assignee strings become "not set" instead of invalid dates.
  if (out.deadline === "") delete out.deadline;
  if (out.assignedTo === "") delete out.assignedTo;
  return out;
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const item = await Requisition.findById(params.id).lean();
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const [directPeople, touchpoints, candidates] = await Promise.all([
      Person.find({ requisitionId: params.id }).sort({ updatedAt: -1 }).lean(),
      Touchpoint.find({ requisitionId: params.id }).sort({ date: -1 }).lean(),
      Candidate.find({ requisitionId: params.id }).sort({ updatedAt: -1 }).lean(),
    ]);
    // Also include people of the same company (case-insensitive) — a
    // contact person auto-attached to another requisition of this
    // company is still this requisition's contact person.
    const companyPeople = await Person.find({ company: companyNameRegex(String(item.company)) })
      .sort({ updatedAt: -1 })
      .lean();
    const seen = new Set<string>();
    const people = [...directPeople, ...companyPeople].filter((p) => {
      const id = String(p._id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return NextResponse.json({ configured: true, item, people, touchpoints, candidates });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const body = normalise(await req.json());
    const before = await Requisition.findById(params.id).lean();
    // Stage changes reset the "days in stage" clock — that is how the
    // dashboard knows how long a requisition has sat in its current stage.
    if (before && typeof body.status === "string" && body.status !== before.status) {
      body.stageUpdatedAt = new Date();
    }
    const item = await Requisition.findByIdAndUpdate(params.id, body, { new: true, runValidators: true });
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (before && typeof body.status === "string" && body.status !== before.status) {
      await logActivity({
        action: `Moved to ${body.status}`,
        entityType: "requisition",
        entityId: params.id,
        entityLabel: `${item.company} · ${item.role}`,
        details: `Stage: ${before.status} → ${body.status}`,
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
