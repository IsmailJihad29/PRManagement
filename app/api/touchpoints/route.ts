import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Touchpoint, Person, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import {
  badRequest,
  mongooseError,
  ok,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, touchpointCreateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Communication notes: a note needs a person OR a requisition (or both).
// Relaxed from the old "requisitionId required" rule so person-level
// notes (e.g. "called the HR manager, no requisition yet") also work.
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "true" && user.role === "Admin";
    const q: Record<string, unknown> = includeArchived ? {} : notArchivedFilter();
    const requisitionId = searchParams.get("requisitionId");
    const personId = searchParams.get("personId");
    const due = searchParams.get("due");
    if (requisitionId) q.requisitionId = requisitionId;
    if (personId) q.personId = personId;
    // ?due=true returns follow-ups whose date has passed (overdue). The
    // dashboard labels this count "overdue" — see components/Dashboard.tsx.
    if (due === "true") q.nextFollowUpDate = { $lte: new Date() };
    const items = await Touchpoint.find(q).sort({ date: -1, createdAt: -1 }).lean();
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/touchpoints");
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = touchpointCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const data = parsed.data;
    if (!data.requisitionId && !data.personId && !data.companyId) {
      return badRequest("Link the note to a requisition, a person, or a company.");
    }
    const item = await Touchpoint.create({
      ...data,
      occurredAt: data.occurredAt || data.date || new Date(),
      ownerId: user.id,
    });
    // Keep the person's contact recency up to date (best effort).
    if (data.personId) {
      await Person.findByIdAndUpdate(data.personId, {
        lastContactedAt: item.occurredAt,
        ...(data.nextFollowUpDate ? { nextFollowUpAt: data.nextFollowUpDate } : {}),
      }).catch(() => undefined);
    }
    await logActivity({
      action: `Logged ${data.type} note`,
      eventType: "touchpoint.created",
      entityType: "touchpoint",
      entityId: String(item._id),
      actorId: user.id,
      actorName: user.name,
      details: data.notes || data.outcome || "",
      relatedIds: {
        requisitionId: item.requisitionId,
        personId: item.personId,
        companyId: item.companyId,
      },
    });
    return ok({ item }, 201);
  } catch (e) {
    return mongooseError(e, "POST /api/touchpoints");
  }
}
