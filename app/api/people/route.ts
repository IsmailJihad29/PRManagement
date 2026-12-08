import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Person, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { resolveCompanyForRecord } from "@/lib/company";
import { attachPersonToOpenRequisition } from "@/lib/autoAttach";
import {
  badRequest,
  mongooseError,
  ok,
  safeSearchRegex,
  unauthorized,
} from "@/lib/http";
import { parseJsonBody, personCreateSchema, zodIssues } from "@/lib/validation";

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
    const status = searchParams.get("connectionStatus");
    const company = searchParams.get("company");
    const search = searchParams.get("search");
    if (status) q.connectionStatus = status;
    if (company) q.company = company;
    if (search) {
      const rx = safeSearchRegex(search);
      q.$or = [{ name: rx }, { company: rx }, { role: rx }, { email: rx }];
    }
    const items = await Person.find(q).sort({ updatedAt: -1 }).lean();
    return ok({ items });
  } catch (e) {
    return mongooseError(e, "GET /api/people");
  }
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = personCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const data = parsed.data;
    const { companyId, created: companyCreated, nearDuplicates } = await resolveCompanyForRecord(
      data.company,
      { id: user.id, name: user.name }
    );
    const item = await Person.create({ ...data, companyId, ownerId: user.id });
    await logActivity({
      action: `Added contact ${data.name} (${data.company})`,
      eventType: "person.created",
      entityType: "person",
      entityId: String(item._id),
      entityLabel: `${data.name} · ${data.company}`,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { companyId, personId: item._id },
    });
    // Auto-attach: exactly one open requisition links automatically;
    // several returns candidates for the user to choose (never a guess).
    let autoAttachedRequisitionId: string | null = null;
    let autoAttachCandidates: { _id: string; role: string; company: string }[] | undefined;
    if (!data.requisitionId) {
      const attach = await attachPersonToOpenRequisition(String(item._id), data.company, {
        companyId: String(companyId),
        actor: { id: user.id, name: user.name },
      });
      autoAttachedRequisitionId = attach.requisitionId;
      if (attach.ambiguous) autoAttachCandidates = attach.candidates;
    }
    return ok(
      {
        item,
        autoAttachedRequisitionId,
        autoAttachCandidates,
        companyCreated,
        companyWarnings: nearDuplicates.length ? nearDuplicates : undefined,
      },
      201
    );
  } catch (e) {
    return mongooseError(e, "POST /api/people");
  }
}
