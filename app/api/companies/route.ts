import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Candidate, CandidateSubmission, Company, Touchpoint, logActivity, notArchivedFilter } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { findNearDuplicateCompanies, normalizeCompanyName } from "@/lib/company";
import {
  badRequest,
  mongooseError,
  ok,
  unauthorized,
} from "@/lib/http";
import { companyCreateSchema, parseJsonBody, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

// Company / Partner profile — now read from the Company collection.
// Each company's requisitions/contacts are matched by companyId first;
// records that have not been linked yet (pre-migration) fall back to a
// normalised-name match, so the view stays correct during the transition.
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "true" && user.role === "Admin";
    const partneredParam = searchParams.get("partnered");
    const companyFilter = includeArchived ? {} : notArchivedFilter();
    const [companies, reqs, people, candidates, touchpoints, submissions] = await Promise.all([
      Company.find(companyFilter).sort({ name: 1 }).lean(),
      Requisition.find({ ...notArchivedFilter() }).sort({ updatedAt: -1 }).lean(),
      Person.find({ ...notArchivedFilter() }).sort({ updatedAt: -1 }).lean(),
      Candidate.find({ ...notArchivedFilter() }).lean(),
      Touchpoint.find({ ...notArchivedFilter() }).lean(),
      CandidateSubmission.find({ ...notArchivedFilter() }).lean(),
    ]);
    const OPEN_STAGES = ["New", "Contacting", "Booked", "Shortlisting"];
    const PARTNER_STAGES = ["Booked", "Shortlisting", "Referred", "Placed"];
    const items = companies.map((company) => {
      const belongs = (r: { companyId?: unknown; company: string }) =>
        (r.companyId && String(r.companyId) === String(company._id)) ||
        (!r.companyId && normalizeCompanyName(r.company) === company.normalizedName);
      const requisitionList = reqs.filter(belongs);
      const contacts = people.filter(belongs);
      const placed = candidates.filter(
        (c) =>
          c.status === "Placed" &&
          c.requisitionId &&
          requisitionList.some((r) => String(r._id) === String(c.requisitionId))
      ).length;
      const activePartners = contacts.filter((p) =>
        ["Connected", "Active Partner"].includes(p.connectionStatus)
      ).length;
      const latestActivity = [requisitionList[0]?.updatedAt, contacts[0]?.updatedAt]
        .filter(Boolean)
        .sort()
        .reverse()[0];
      // Latest touchpoint for this company, via any link path: direct
      // companyId, one of its people, or one of its requisitions.
      const contactIds = new Set(contacts.map((p) => String(p._id)));
      const reqIds = new Set(requisitionList.map((r) => String(r._id)));
      const companyTouchpoints = touchpoints.filter(
        (t) =>
          (t.companyId && String(t.companyId) === String(company._id)) ||
          (t.personId && contactIds.has(String(t.personId))) ||
          (t.requisitionId && reqIds.has(String(t.requisitionId)))
      );
      const lastTouchAt = companyTouchpoints
        .map((t) => t.occurredAt || t.date)
        .filter(Boolean)
        .sort((a, b) => new Date(b as Date).getTime() - new Date(a as Date).getTime())[0];
      // Referrals sent for this company's requisitions.
      const referrals = submissions.filter(
        (s) => s.referredAt && s.requisitionId && reqIds.has(String(s.requisitionId))
      ).length;
      const openRequisitions = requisitionList.filter((r) => OPEN_STAGES.includes(r.status)).length;
      // Partner = relationshipStatus "Active Partner" OR ≥1 requisition
      // in Booked / Shortlisting / Referred / Placed.
      const partnered =
        company.relationshipStatus === "Active Partner" ||
        requisitionList.some((r) => PARTNER_STAGES.includes(r.status));
      return {
        _id: String(company._id),
        name: company.name,
        company: company.name,
        normalizedName: company.normalizedName,
        website: company.website,
        industry: company.industry,
        location: company.location,
        source: company.source,
        relationshipStatus: company.relationshipStatus,
        archivedAt: company.archivedAt,
        requisitions: requisitionList.length,
        people: contacts.length,
        candidates: candidates.filter(
          (c) => c.requisitionId && requisitionList.some((r) => String(r._id) === String(c.requisitionId))
        ).length,
        placed,
        activePartners,
        partnerStatus: activePartners > 0 ? "Active Partner" : "Dormant",
        latestActivity,
        lastTouchAt,
        referrals,
        openRequisitions,
        partnered,
        contacts,
        requisitionList,
      };
    });
    // ?partnered=true lists partner companies only; ?partnered=false the rest.
    const filtered =
      partneredParam === "true" ? items.filter((i) => i.partnered) :
      partneredParam === "false" ? items.filter((i) => !i.partnered) :
      items;
    return ok({ items: filtered });
  } catch (e) {
    return mongooseError(e, "GET /api/companies");
  }
}

// POST /api/companies — create a company directly. A company with the
// same normalised name already exists → 409 (never silently merge).
export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const body = await parseJsonBody(req);
    const parsed = companyCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const normalizedName = normalizeCompanyName(parsed.data.name);
    const existing = await Company.findOne({ normalizedName });
    if (existing) {
      return NextResponse.json(
        { error: `A company named "${existing.name}" already exists.` },
        { status: 409 }
      );
    }
    const nearDuplicates = await findNearDuplicateCompanies(parsed.data.name);
    const item = await Company.create({
      ...parsed.data,
      normalizedName,
      ownerId: user.id,
    });
    await logActivity({
      action: `Added company ${item.name}`,
      eventType: "company.created",
      entityType: "company",
      entityId: String(item._id),
      entityLabel: item.name,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { companyId: item._id },
    });
    return ok({ item, companyWarnings: nearDuplicates.length ? nearDuplicates : undefined }, 201);
  } catch (e) {
    return mongooseError(e, "POST /api/companies");
  }
}
