import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Candidate, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { forbidden, mongooseError, notFound, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/candidates/[id]/restore — Admin only.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can restore a candidate.");
    const item = await Candidate.findByIdAndUpdate(params.id, { archivedAt: null }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Restored candidate ${item.name}`,
      eventType: "candidate.updated",
      entityType: "candidate",
      entityId: params.id,
      entityLabel: item.name,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { candidateId: item._id },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "POST /api/candidates/[id]/restore");
  }
}
