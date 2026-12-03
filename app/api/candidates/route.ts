import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Candidate } from "@/lib/models";

export const dynamic = "force-dynamic";

function normalise(body: Record<string, unknown>): Record<string, unknown> {
  const skillsRaw = body.skills;
  const skills = Array.isArray(skillsRaw)
    ? skillsRaw.map(String).map((s) => s.trim()).filter(Boolean)
    : typeof skillsRaw === "string"
      ? skillsRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
  return { ...body, skills };
}

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const q: Record<string, unknown> = {};
    const status = searchParams.get("status");
    const requisitionId = searchParams.get("requisitionId");
    const search = searchParams.get("search");
    if (status) q.status = status;
    if (requisitionId) q.requisitionId = requisitionId;
    if (search) {
      q.$or = [
        { name: { $regex: search, $options: "i" } },
        { role: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }
    const items = await Candidate.find(q).sort({ updatedAt: -1 }).lean();
    return NextResponse.json({ configured: true, items });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const body = normalise(await req.json());
    if (!body.name) return NextResponse.json({ error: "name is required" }, { status: 400 });
    const item = await Candidate.create(body);
    return NextResponse.json({ configured: true, item }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
