import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition } from "@/lib/models";
import { attachExistingPerson } from "@/lib/autoAttach";

export const dynamic = "force-dynamic";

function normalise(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  const skillsRaw = body.skills;
  out.skills = Array.isArray(skillsRaw)
    ? skillsRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof skillsRaw === "string"
      ? skillsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
  const tagsRaw = body.tags;
  out.tags = Array.isArray(tagsRaw)
    ? tagsRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof tagsRaw === "string"
      ? tagsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
  if (out.deadline === "") delete out.deadline;
  if (out.assignedTo === "") delete out.assignedTo;
  return out;
}

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const status = searchParams.get("status");
    const source = searchParams.get("source");
    const search = searchParams.get("search");
    if (status) q.status = status;
    if (source) q.source = source;
    if (search) {
      q.$or = [
        { company: { $regex: search, $options: "i" } },
        { role: { $regex: search, $options: "i" } },
        { location: { $regex: search, $options: "i" } },
        { tags: { $regex: search, $options: "i" } },
        { skills: { $regex: search, $options: "i" } },
      ];
    }
    const items = await Requisition.find(q).sort({ updatedAt: -1 }).lean();
    return NextResponse.json({ configured: true, items });
  } catch (e) {
    return NextResponse.json({ configured: true, error: String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const body = normalise(await req.json());
    if (!body.company || !body.role) {
      return NextResponse.json({ error: "company and role are required" }, { status: 400 });
    }
    const item = await Requisition.create(body);
    // Auto-attach: if this company already has a contact person, link
    // them to this new requisition so it never shows up as "needs a
    // contact person" — the detail view shows them as already attached.
    const autoAttachedPersonId = await attachExistingPerson(String(body.company), String(item._id));
    return NextResponse.json({ configured: true, item, autoAttachedPersonId }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
