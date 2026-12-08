import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Touchpoint, logActivity } from "@/lib/models";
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
import { parseJsonBody, touchpointUpdateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Edit or archive a single communication note.
// Edits ARE logged (touchpoint.edited with before/after) — the old code
// edited silently, which the audit flagged: history must survive edits.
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
    const parsed = touchpointUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const before = await Touchpoint.findById(params.id).lean();
    if (!before) return notFound();
    const data = { ...parsed.data } as Record<string, unknown>;
    if (data.date && !data.occurredAt) data.occurredAt = data.date;
    const item = await Touchpoint.findByIdAndUpdate(params.id, data, { new: true, runValidators: true });
    if (!item) return notFound();
    const changed: Record<string, unknown> = {};
    const beforeRec = before as unknown as Record<string, unknown>;
    for (const k of Object.keys(data)) {
      if (String(beforeRec[k]) !== String(data[k])) changed[k] = data[k];
    }
    await logActivity({
      action: `Edited ${before.type} note`,
      eventType: "touchpoint.edited",
      entityType: "touchpoint",
      entityId: params.id,
      actorId: user.id,
      actorName: user.name,
      before: {
        notes: before.notes,
        outcome: before.outcome,
        nextStep: before.nextStep,
        replyStatus: before.replyStatus,
        date: before.date,
      },
      after: changed,
      relatedIds: {
        requisitionId: before.requisitionId,
        personId: before.personId,
        companyId: before.companyId,
      },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "PUT /api/touchpoints/[id]");
  }
}

// DELETE archives instead of hard-deleting (Phase 1 soft delete).
// The note stays in history; only an Admin can archive it.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a note.");
    const item = await Touchpoint.findByIdAndUpdate(params.id, { archivedAt: new Date() }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Archived ${item.type} note`,
      eventType: "touchpoint.deleted",
      entityType: "touchpoint",
      entityId: params.id,
      actorId: user.id,
      actorName: user.name,
      relatedIds: {
        requisitionId: item.requisitionId,
        personId: item.personId,
        companyId: item.companyId,
      },
    });
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/touchpoints/[id]");
  }
}
