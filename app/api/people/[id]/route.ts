import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Person, Touchpoint, Requisition, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { resolveCompanyForRecord } from "@/lib/company";
import {
  badRequest,
  forbidden,
  mongooseError,
  notFound,
  ok,
  stripProtectedFields,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, personUpdateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Person detail: the person, their full communication timeline,
// and every requisition they are linked to.
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const item = await Person.findById(params.id).lean();
    if (!item) return notFound();
    const [touchpoints, linked, companyRequisitions] = await Promise.all([
      Touchpoint.find({ personId: params.id, ...notArchivedFilter() }).sort({ date: -1, createdAt: -1 }).lean(),
      item.requisitionId
        ? Requisition.find({ _id: item.requisitionId, ...notArchivedFilter() }).lean()
        : Promise.resolve([]),
      Requisition.find({ company: item.company, ...notArchivedFilter() }).sort({ updatedAt: -1 }).limit(20).lean(),
    ]);
    return ok({ item, touchpoints, requisitions: linked, companyRequisitions });
  } catch (e) {
    return mongooseError(e, "GET /api/people/[id]");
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
    const parsed = personUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const before = await Person.findById(params.id).lean();
    if (!before) return notFound();
    // If the company name changed, resolve the new company (same rules as create).
    const data = { ...parsed.data } as Record<string, unknown>;
    if (typeof data.company === "string" && data.company !== before.company) {
      const r = await resolveCompanyForRecord(data.company, { id: user.id, name: user.name });
      data.companyId = r.companyId;
    }
    const item = await Person.findByIdAndUpdate(params.id, data, { new: true, runValidators: true });
    if (!item) return notFound();
    const changed: Record<string, unknown> = {};
    for (const k of Object.keys(data)) {
      if (String((before as Record<string, unknown>)[k]) !== String(data[k])) changed[k] = data[k];
    }
    await logActivity({
      action: `Updated contact ${item.name}`,
      eventType: "person.updated",
      entityType: "person",
      entityId: params.id,
      entityLabel: `${item.name} · ${item.company}`,
      actorId: user.id,
      actorName: user.name,
      before: { name: before.name, company: before.company, connectionStatus: before.connectionStatus },
      after: changed,
      relatedIds: { personId: item._id },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "PUT /api/people/[id]");
  }
}

// DELETE archives instead of hard-deleting (Phase 1 soft delete).
// The person's touchpoints and requisition links stay intact. Admin only.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a contact.");
    const item = await Person.findByIdAndUpdate(params.id, { archivedAt: new Date() }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Archived contact ${item.name} (${item.company})`,
      eventType: "person.updated",
      entityType: "person",
      entityId: params.id,
      entityLabel: `${item.name} · ${item.company}`,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { personId: item._id },
    });
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/people/[id]");
  }
}
