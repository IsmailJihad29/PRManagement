import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { CandidateSubmission, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { forbidden, mongooseError, notFound, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

// POST /api/submissions/[id]/restore — Admin only.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can restore a submission.");
    const item = await CandidateSubmission.findByIdAndUpdate(
      params.id,
      { archivedAt: null },
      { new: true }
    );
    if (!item) return notFound();
    await logActivity({
      action: "Restored a candidate submission",
      eventType: "candidate.updated",
      entityType: "submission",
      entityId: params.id,
      actorId: user.id,
      actorName: user.name,
      relatedIds: {
        candidateId: item.candidateId,
        requisitionId: item.requisitionId,
        submissionId: item._id,
      },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "POST /api/submissions/[id]/restore");
  }
}
