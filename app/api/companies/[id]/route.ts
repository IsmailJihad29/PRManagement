import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Company, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { normalizeCompanyName } from "@/lib/company";
import {
  badRequest,
  forbidden,
  mongooseError,
  notFound,
  ok,
  stripProtectedFields,
  unauthorized,
} from "@/lib/http";
import { companyUpdateSchema, parseJsonBody, zodIssues } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const item = await Company.findById(params.id).lean();
    if (!item) return notFound();
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "GET /api/companies/[id]");
  }
}

// PUT — update company details. Renaming is safe: links use companyId,
// so the name (and its normalised key) can change without breaking
// anything. A rename that collides with another company → 409.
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
    const parsed = companyUpdateSchema.safeParse(stripProtectedFields(raw as Record<string, unknown>));
    if (!parsed.success) {
      return badRequest("Check the form and try again.", zodIssues(parsed.error));
    }
    const before = await Company.findById(params.id).lean();
    if (!before) return notFound();
    const data = { ...parsed.data } as Record<string, unknown>;
    if (typeof data.name === "string" && data.name !== before.name) {
      const normalizedName = normalizeCompanyName(data.name);
      const clash = await Company.findOne({ normalizedName, _id: { $ne: params.id } });
      if (clash) {
        return NextResponse.json(
          { error: `A company named "${clash.name}" already exists.` },
          { status: 409 }
        );
      }
      data.normalizedName = normalizedName;
    }
    const item = await Company.findByIdAndUpdate(params.id, data, { new: true, runValidators: true });
    if (!item) return notFound();
    await logActivity({
      action: `Updated company ${item.name}`,
      eventType: "company.updated",
      entityType: "company",
      entityId: params.id,
      entityLabel: item.name,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { companyId: item._id },
    });
    return ok({ item });
  } catch (e) {
    return mongooseError(e, "PUT /api/companies/[id]");
  }
}

// DELETE archives the company (Admin only). Requisitions, people and
// touchpoints are NOT touched — archiving a company never deletes history.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can archive a company.");
    const item = await Company.findByIdAndUpdate(params.id, { archivedAt: new Date() }, { new: true });
    if (!item) return notFound();
    await logActivity({
      action: `Archived company ${item.name}`,
      eventType: "company.archived",
      entityType: "company",
      entityId: params.id,
      entityLabel: item.name,
      actorId: user.id,
      actorName: user.name,
      relatedIds: { companyId: item._id },
    });
    return ok({ ok: true, archived: true });
  } catch (e) {
    return mongooseError(e, "DELETE /api/companies/[id]");
  }
}
