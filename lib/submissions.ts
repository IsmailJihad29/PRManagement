import mongoose from "mongoose";
import { Candidate, CandidateSubmission, Requisition, logActivity } from "./models";
import type { SessionUser } from "./auth";
import { dhakaDateOf, startOfDhakaDay } from "./reports/periods";

/**
 * Shared CandidateSubmission logic (used by /api/submissions and by
 * /api/candidates/[id]/submissions). The full referral workflow UI is
 * Phase 2 — this is the model + API layer only.
 */

// Map a submission status change to the Activity event type.
export function submissionEventType(status: string): string {
  switch (status) {
    case "Matched":
      return "candidate.matched";
    case "Shortlisted":
      return "candidate.shortlisted";
    case "CV Sent":
      return "candidate.referred";
    case "Hired":
      return "candidate.hired";
    default:
      return "candidate.updated";
  }
}

// DEPRECATED sync: the old global Candidate.status is kept as a display
// fallback until the Phase 2 submission UI lands. When a submission moves,
// mirror the most significant outcome onto the candidate profile.
const STATUS_TO_CANDIDATE: Record<string, string> = {
  Shortlisted: "Shortlisted",
  "CV Sent": "Sent as Referral",
  Hired: "Placed",
  Rejected: "Rejected",
};

export async function syncCandidateStatus(candidateId: string, submissionStatus: string): Promise<void> {
  const mapped = STATUS_TO_CANDIDATE[submissionStatus];
  if (!mapped) return;
  await Candidate.findByIdAndUpdate(candidateId, { status: mapped }).catch(() => undefined);
}

// Map the UI's global candidate status back to the per-requisition
// submission status (inverse of STATUS_TO_CANDIDATE above).
const CANDIDATE_TO_SUBMISSION: Record<string, string> = {
  Shortlisted: "Shortlisted",
  "Sent as Referral": "CV Sent",
  Placed: "Hired",
  Rejected: "Rejected",
};

/**
 * Keep the per-requisition submission in step when the UI edits the
 * candidate's global status. The candidate form and the
 * requisition-detail actions only ever PUT /api/candidates/[id] — the
 * submission is never touched there — but Reports counts hires by
 * submission.hireDate, so without this a "Placed" candidate never
 * shows up as a hire.
 *
 *  - status "Placed" → the linked active submission becomes "Hired"
 *    and hireDate is set to today (Asia/Dhaka, start of day) when it
 *    does not already have one; an existing hireDate is kept.
 *  - any other status → if the linked submission is "Hired" or already
 *    has a hireDate, it goes back to the status for the new candidate
 *    status and hireDate is cleared (a hire that did not happen must
 *    not stay counted).
 *  - no status in the payload → nothing to do.
 *
 * Scope: the submission for `requisitionId` when given (the UI sends
 * it in a requisition context); otherwise every active submission of
 * the candidate. `now` is injectable so tests can freeze the clock.
 * Status changes go through updateSubmission so the candidate status
 * stays in sync and the move is logged as an Activity event.
 */
export async function syncSubmissionHire(
  candidateId: string,
  candidateStatus: string | undefined,
  opts: { requisitionId?: string; actor: SessionUser; now?: Date },
): Promise<void> {
  if (!candidateStatus) return;
  const q: Record<string, unknown> = { candidateId, archivedAt: null };
  if (opts.requisitionId) q.requisitionId = opts.requisitionId;
  const submissions = await CandidateSubmission.find(q).sort({ updatedAt: -1 }).lean();
  const today = startOfDhakaDay(dhakaDateOf(opts.now ?? new Date()));
  for (const sub of submissions) {
    const id = String(sub._id);
    if (candidateStatus === "Placed") {
      // Already hired with a date — keep the original hire date.
      if (sub.status === "Hired" && sub.hireDate) continue;
      const patch: Record<string, unknown> = {};
      if (sub.status !== "Hired") patch.status = "Hired";
      if (!sub.hireDate) patch.hireDate = today;
      if (Object.keys(patch).length > 0) await updateSubmission(id, patch, opts.actor);
    } else {
      if (sub.status !== "Hired" && !sub.hireDate) continue;
      await updateSubmission(
        id,
        { status: CANDIDATE_TO_SUBMISSION[candidateStatus] ?? "CV Sent", hireDate: null },
        opts.actor,
      );
    }
  }
}

/**
 * Keep the per-requisition submission in step when the UI edits the
 * candidate's global status — the referral side of syncSubmissionHire.
 * The candidate form and the requisition-detail "Send referral" action
 * only ever PUT /api/candidates/[id] — the submission is never touched
 * there — but Reports counts referrals by submission.referredAt, so
 * without this a referred candidate never shows up as a referral.
 *
 *  - status "Sent as Referral" → the linked active submission becomes
 *    "CV Sent" and referredAt is set to today (Asia/Dhaka, start of
 *    day) when it does not already have one; an existing referredAt is
 *    kept.
 *  - any other status → if the linked submission is "CV Sent" or
 *    already has a referredAt, it goes back to the status for the new
 *    candidate status and referredAt is cleared (a referral that did
 *    not happen must not stay counted). For "Placed" that means
 *    "Hired" (the hire sync then sets hireDate); for "Shortlisted"
 *    "Shortlisted"; for "Rejected" "Rejected".
 *  - no status in the payload → nothing to do.
 *
 * Call this BEFORE syncSubmissionHire in the candidates PUT: when a
 * referral turns into a hire, the referral sync moves the submission
 * to "Hired" and clears referredAt, and the hire sync then sets
 * hireDate; in the other direction the hire sync clears hireDate
 * after the referral sync has re-marked the submission "CV Sent".
 * Scope and `now` follow syncSubmissionHire. Status changes go
 * through updateSubmission so the candidate status stays in sync and
 * the move is logged as an Activity event.
 */
export async function syncSubmissionReferral(
  candidateId: string,
  candidateStatus: string | undefined,
  opts: { requisitionId?: string; actor: SessionUser; now?: Date },
): Promise<void> {
  if (!candidateStatus) return;
  const q: Record<string, unknown> = { candidateId, archivedAt: null };
  if (opts.requisitionId) q.requisitionId = opts.requisitionId;
  const submissions = await CandidateSubmission.find(q).sort({ updatedAt: -1 }).lean();
  const today = startOfDhakaDay(dhakaDateOf(opts.now ?? new Date()));
  for (const sub of submissions) {
    const id = String(sub._id);
    if (candidateStatus === "Sent as Referral") {
      // Already referred with a date — keep the original referral date.
      if (sub.status === "CV Sent" && sub.referredAt) continue;
      const patch: Record<string, unknown> = {};
      if (sub.status !== "CV Sent") patch.status = "CV Sent";
      if (!sub.referredAt) patch.referredAt = today;
      if (Object.keys(patch).length > 0) await updateSubmission(id, patch, opts.actor);
    } else {
      const target = CANDIDATE_TO_SUBMISSION[candidateStatus] ?? "CV Sent";
      if (sub.status !== "CV Sent" && !sub.referredAt) continue;
      if (sub.status === target && !sub.referredAt) continue;
      // A referral that turns into a hire keeps its referral date: the
      // referral happened, the hire is its outcome. Only a genuine undo
      // (back to Shortlisted / Rejected) clears referredAt.
      const patch: Record<string, unknown> = { status: target };
      if (candidateStatus !== "Placed") patch.referredAt = null;
      await updateSubmission(id, patch, opts.actor);
    }
  }
}

export async function listSubmissions(filter: {
  candidateId?: string;
  requisitionId?: string;
  status?: string;
}) {
  const q: Record<string, unknown> = { archivedAt: null };
  if (filter.candidateId) q.candidateId = filter.candidateId;
  if (filter.requisitionId) q.requisitionId = filter.requisitionId;
  if (filter.status) q.status = filter.status;
  const items = await CandidateSubmission.find(q)
    .sort({ updatedAt: -1 })
    .populate("requisitionId", "company role status")
    .populate("candidateId", "name role email phone")
    .lean();
  return items;
}

export async function createSubmission(
  data: {
    candidateId: string;
    requisitionId: string;
    matchScore?: number;
    matchRationale?: string;
    matchMethod?: string;
    status?: string;
    referredAt?: Date;
    interviewEvents?: { date: Date; round?: string; result?: string }[];
    offerDate?: Date;
    hireDate?: Date;
    resultReason?: string;
    notes?: string;
  },
  actor: SessionUser
) {
  const candidate = await Candidate.findById(data.candidateId).lean();
  if (!candidate) {
    const e = new Error("Candidate not found.") as Error & { statusCode?: number };
    e.statusCode = 404;
    throw e;
  }
  const requisition = await Requisition.findById(data.requisitionId).lean();
  if (!requisition) {
    const e = new Error("Requisition not found.") as Error & { statusCode?: number };
    e.statusCode = 404;
    throw e;
  }
  const existing = await CandidateSubmission.findOne({
    candidateId: data.candidateId,
    requisitionId: data.requisitionId,
    archivedAt: null,
  });
  if (existing) {
    const e = new Error("This candidate already has a submission for this requisition.") as Error & {
      statusCode?: number;
    };
    e.statusCode = 409;
    throw e;
  }
  const item = await CandidateSubmission.create({ ...data, ownerId: actor.id });
  await logActivity({
    action: `Matched candidate ${candidate.name} to ${requisition.company} · ${requisition.role}`,
    eventType: submissionEventType(item.status),
    entityType: "submission",
    entityId: String(item._id),
    entityLabel: `${candidate.name} → ${requisition.company} · ${requisition.role}`,
    actorId: actor.id,
    actorName: actor.name,
    after: { status: item.status },
    relatedIds: {
      candidateId: item.candidateId as mongoose.Types.ObjectId,
      requisitionId: item.requisitionId as mongoose.Types.ObjectId,
      submissionId: item._id as mongoose.Types.ObjectId,
    },
  });
  return item;
}

export async function updateSubmission(
  id: string,
  data: Record<string, unknown>,
  actor: SessionUser
) {
  const before = await CandidateSubmission.findById(id).lean();
  if (!before) {
    const e = new Error("Not found.") as Error & { statusCode?: number };
    e.statusCode = 404;
    throw e;
  }
  const item = await CandidateSubmission.findByIdAndUpdate(id, data, {
    new: true,
    runValidators: true,
  });
  if (!item) {
    const e = new Error("Not found.") as Error & { statusCode?: number };
    e.statusCode = 404;
    throw e;
  }
  const newStatus = typeof data.status === "string" ? data.status : undefined;
  if (newStatus && newStatus !== before.status) {
    await syncCandidateStatus(String(item.candidateId), newStatus);
    const candidate = await Candidate.findById(item.candidateId).lean();
    const requisition = await Requisition.findById(item.requisitionId).lean();
    await logActivity({
      action: `Candidate ${candidate?.name || ""} moved to ${newStatus} for ${requisition?.company || ""} · ${requisition?.role || ""}`,
      eventType: submissionEventType(newStatus),
      entityType: "submission",
      entityId: id,
      entityLabel: `${candidate?.name || ""} → ${requisition?.company || ""} · ${requisition?.role || ""}`,
      actorId: actor.id,
      actorName: actor.name,
      before: { status: before.status },
      after: { status: newStatus },
      relatedIds: {
        candidateId: item.candidateId as mongoose.Types.ObjectId,
        requisitionId: item.requisitionId as mongoose.Types.ObjectId,
        submissionId: item._id as mongoose.Types.ObjectId,
      },
    });
  }
  return item;
}
