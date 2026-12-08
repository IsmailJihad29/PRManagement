import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { CandidateSubmission, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { updateSubmission } from "@/lib/submissions";
import {
  badRequest,
  forbidden,
  mongooseError,
  notFound,
  ok,
  stripProtectedFields,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, submissionUpdateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const item = await CandidateSubmission.findById(params.id)
      .populate("requisitionId", "company role status")
      .populate("candidateId", "name role email phone")
      .lean();
    if (!item) return notFound();
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "GET /api/submissions/[id]");
  }
}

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
    const parsed = submissionUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const item = await updateSubmission(params.id, parsed.data as Record<string, unknown>, user);
    return ok({ item });
  } catch (e) {
    const statusCode = (e as { statusCode?: number }).statusCode;
    if (statusCode === 404) return notFound();
    return mongooseError(e, "PUT /api/submissions/[id]");
  }
}

// DELETE archives the submission (Admin only). The candidate profile and
// the requisition are untouched.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a submission.");
    const item = await CandidateSubmission.findByIdAndUpdate(
      params.id,
      { archivedAt: new Date() },
      { new: true }
    );
    if (!item) return notFound();
    await logActivity({
      action: "Archived a candidate submission",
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
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/submissions/[id]");
  }
}
