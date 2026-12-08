import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { companyNameRegex } from "@/lib/autoAttach";
import {
  badRequest,
  forbidden,
  mongooseError,
  notFound,
  ok,
  stripProtectedFields,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, requisitionUpdateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(_req);
    if (!user) return unauthorized();
    const item = await Requisition.findById(params.id).lean();
    if (!item) return notFound();
    const [directPeople, touchpoints, candidates] = await Promise.all([
      Person.find({ requisitionId: params.id, archivedAt: null }).sort({ updatedAt: -1 }).lean(),
      Touchpoint.find({ requisitionId: params.id, archivedAt: null }).sort({ date: -1 }).lean(),
      Candidate.find({ requisitionId: params.id, archivedAt: null }).sort({ updatedAt: -1 }).lean(),
    ]);
    // Also include people of the same company (case-insensitive) — a
    // contact person auto-attached to another requisition of this
    // company is still this requisition's contact person.
    const companyPeople = await Person.find({
      company: companyNameRegex(String(item.company)),
      archivedAt: null,
    })
      .sort({ updatedAt: -1 })
      .lean();
    const seen = new Set<string>();
    const people = [...directPeople, ...companyPeople].filter((p) => {
      const id = String(p._id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return ok({ item, people, touchpoints, candidates });
  } catch (e) {
    return mongooseError(e, "GET /api/requisitions/[id]");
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
    const parsed = requisitionUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const body = parsed.data as Record<string, unknown>;
    const before = await Requisition.findById(params.id).lean();
    if (!before) return notFound();
    const stageChanged = typeof body.status === "string" && body.status !== before.status;
    // Closed is a non-placement terminal outcome: it requires a reason.
    // (Checked against the stored record, so a requisition that already
    // has a closeReason can be closed without sending it again.)
    if (stageChanged && body.status === "Closed") {
      const reason = (body.closeReason as string | undefined) || before.closeReason;
      if (!reason || !reason.trim()) {
        return badRequest("A close reason is required when closing a requisition.");
      }
    }
    if (stageChanged) body.stageUpdatedAt = new Date();
    const item = await Requisition.findByIdAndUpdate(params.id, body, { new: true, runValidators: true });
    if (!item) return notFound();
    if (stageChanged) {
      await logActivity({
        action: `Moved to ${body.status}`,
        eventType: "requisition.stage_changed",
        entityType: "requisition",
        entityId: params.id,
        entityLabel: `${item.company} · ${item.role}`,
        actorId: user.id,
        actorName: user.name,
        before: { status: before.status },
        after: { status: body.status },
        details: `Stage: ${before.status} → ${body.status}`,
        relatedIds: { requisitionId: item._id },
      });
    } else {
      await logActivity({
        action: `Updated requisition ${item.company} · ${item.role}`,
        eventType: "record.updated",
        entityType: "requisition",
        entityId: params.id,
        entityLabel: `${item.company} · ${item.role}`,
        actorId: user.id,
        actorName: user.name,
        relatedIds: { requisitionId: item._id },
      });
    }
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "PUT /api/requisitions/[id]");
  }
}

// DELETE archives instead of hard-deleting (Phase 1 soft delete).
// Touchpoints are NEVER deleted as a side effect; links stay intact so
// the history remains readable. Admin only.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a requisition.");
    const item = await Requisition.findByIdAndUpdate(
      params.id,
      { archivedAt: new Date() },
      { new: true }
    );
    if (!item) return notFound();
    await logActivity({
      action: `Archived requisition ${item.company} · ${item.role}`,
      eventType: "requisition.archived",
      entityType: "requisition",
      entityId: params.id,
      entityLabel: `${item.company} · ${item.role}`,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { requisitionId: item._id },
    });
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/requisitions/[id]");
  }
}
