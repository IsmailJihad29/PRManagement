import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Candidate, logActivity } from "@/lib/models";
import { syncSubmissionHire, syncSubmissionReferral } from "@/lib/submissions";
import { getAuth } from "@/lib/auth";
import {
  badRequest,
  forbidden,
  mongooseError,
  notFound,
  ok,
  stripProtectedFields,
  unauthorized,
} from "@/lib/http";
import { candidateUpdateSchema, parseJsonBody, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const raw = await parseJsonBody(req);
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return badRequest("Invalid request body.");
    }
    const parsed = candidateUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const item = await Candidate.findByIdAndUpdate(params.id, parsed.data, { new: true, runValidators: true });
    if (!item) return notFound();
    // The UI edits the candidate's global status; keep the linked
    // submission's referral + hire state in step (Reports counts
    // referrals by submission.referredAt and hires by
    // submission.hireDate — see syncSubmissionReferral /
    // syncSubmissionHire). Referral first: a referral turning into a
    // hire clears referredAt, then the hire sync sets hireDate.
    // Scope: the requisition in the request when given, else the
    // candidate's stored requisition, else every active submission.
    const syncOpts = {
      requisitionId: parsed.data.requisitionId
        ? String(parsed.data.requisitionId)
        : item.requisitionId
          ? String(item.requisitionId)
          : undefined,
      actor: user,
    };
    await syncSubmissionReferral(params.id, parsed.data.status, syncOpts);
    await syncSubmissionHire(params.id, parsed.data.status, syncOpts);
    await logActivity({
      action: `Updated candidate ${item.name}`,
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
    return mongooseError(e, "PUT /api/candidates/[id]");
  }
}

// DELETE archives instead of hard-deleting (Phase 1 soft delete).
// The candidate's submissions stay intact. Admin only.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a candidate.");
    const item = await Candidate.findByIdAndUpdate(params.id, { archivedAt: new Date() }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Archived candidate ${item.name}`,
      eventType: "candidate.updated",
      entityType: "candidate",
      entityId: params.id,
      entityLabel: item.name,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { candidateId: item._id },
    });
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/candidates/[id]");
  }
}
