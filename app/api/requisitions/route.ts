import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { resolveCompanyForRecord } from "@/lib/company";
import { attachExistingPerson } from "@/lib/autoAttach";
import {
  badRequest,
  mongooseError,
  ok,
  safeSearchRegex,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, requisitionCreateSchema, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "true" && user.role === "Admin";
    const q: Record<string, unknown> = includeArchived ? {} : notArchivedFilter();
    const status = searchParams.get("status");
    const source = searchParams.get("source");
    const search = searchParams.get("search");
    if (status) q.status = status;
    if (source) q.source = source;
    if (search) {
      const rx = safeSearchRegex(search);
      q.$or = [
        { company: rx },
        { role: rx },
        { location: rx },
        { tags: rx },
        { skills: rx },
      ];
    }
    const items = await Requisition.find(q).sort({ updatedAt: -1 }).lean();
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/requisitions");
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = requisitionCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const data = parsed.data;
    // Resolve the company name to a Company record (creates it on first use).
    const { companyId, created: companyCreated, nearDuplicates } = await resolveCompanyForRecord(
      data.company,
      { id: user.id, name: user.name }
    );
    const item = await Requisition.create({
      ...data,
      companyId,
      ownerId: user.id,
      collectedAt: data.collectedAt || data.receivedDate || new Date(),
    });
    await logActivity({
      action: `Added requisition ${data.company} · ${data.role}`,
      eventType: "requisition.created",
      entityType: "requisition",
      entityId: String(item._id),
      entityLabel: `${data.company} · ${data.role}`,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { companyId, requisitionId: item._id },
    });
    // Safe auto-attach: exactly one eligible contact attaches; several
    // returns candidates for the user to choose (never a random pick).
    const attach = await attachExistingPerson(data.company, String(item._id), {
      companyId: String(companyId),
      actor: { id: user.id, name: user.name },
    });
    return ok(
      {
        item,
        autoAttachedPersonId: attach.attachedId,
        autoAttachCandidates: attach.ambiguous ? attach.candidates : undefined,
        companyCreated,
        companyWarnings: nearDuplicates.length ? nearDuplicates : undefined,
      },
      201
    );
  } catch (e) {
    return mongooseError(e, "POST /api/requisitions");
  }
}
