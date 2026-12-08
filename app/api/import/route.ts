import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { resolveCompanyForRecord } from "@/lib/company";
import { attachExistingPerson, attachPersonToOpenRequisition } from "@/lib/autoAttach";
import {
  badRequest,
  forbidden,
  mongooseError,
  ok,
  unauthorized,
} from "@/lib/http";
import {
  importSchema,
  parseJsonBody,
  personCreateSchema,
  requisitionCreateSchema,
  zodIssues,
} from "@/lib/validation";

export const dynamic = "force-dynamic";

// CSV import — Admin only. The dashboard parses the CSV in the browser
// and sends plain JSON rows here. Only whitelisted fields are accepted,
// at most 200 rows per import. Every row is validated with the same zod
// schemas as the create endpoints, and imported requisitions/people now
// run the same company resolution + safe auto-attach as manual creates
// (the old import skipped both). No duplicate detection yet — that is a
// Phase 4 import-preview concern; re-importing the same file can still
// create duplicates, and the import summary says so.
const REQ_FIELDS = ["company", "role", "source", "sourceLink", "headcount", "skills", "budget", "location", "priority", "receivedDate", "status", "notes", "assignedTo", "deadline", "tags"];
const PEOPLE_FIELDS = ["name", "role", "company", "email", "phone", "whatsapp", "linkedin", "connectionStatus", "notes"];

function pick(row: Record<string, unknown>, allowed: string[]) {
  const out: Record<string, unknown> = {};
  for (const k of allowed) {
    if (row[k] !== undefined && row[k] !== "") out[k] = row[k];
  }
  return out;
}

export async function POST(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    if (user.role !== "Admin") return forbidden("Only an Admin can import data.");
    const body = await parseJsonBody(req);
    const parsed = importSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("kind must be requisitions or people, with 1–200 rows.", zodIssues(parsed.error));
    }
    const { kind, rows } = parsed.data;
    let imported = 0;
    const errors: string[] = [];
    if (kind === "requisitions") {
      for (let i = 0; i < rows.length; i++) {
        const picked = pick(rows[i] as Record<string, unknown>, REQ_FIELDS);
        if (typeof picked.skills === "string") picked.skills = picked.skills.split(",").map((s: string) => s.trim()).filter(Boolean);
        if (typeof picked.tags === "string") picked.tags = picked.tags.split(",").map((s: string) => s.trim()).filter(Boolean);
        if (picked.headcount !== undefined) picked.headcount = Number(picked.headcount) || 1;
        const validated = requisitionCreateSchema.safeParse(picked);
        if (!validated.success) {
          errors.push(`Row ${i + 1}: ${validated.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
          continue;
        }
        try {
          const { companyId } = await resolveCompanyForRecord(validated.data.company, {
            id: user.id,
            name: user.name,
          });
          const item = await Requisition.create({ ...validated.data, companyId, ownerId: user.id });
          await attachExistingPerson(validated.data.company, String(item._id), {
            companyId: String(companyId),
            actor: { id: user.id, name: user.name },
          });
          imported += 1;
        } catch (e) {
          errors.push(`Row ${i + 1}: ${e instanceof Error ? e.message : "Could not import this row."}`);
        }
      }
    } else {
      for (let i = 0; i < rows.length; i++) {
        const picked = pick(rows[i] as Record<string, unknown>, PEOPLE_FIELDS);
        const validated = personCreateSchema.safeParse(picked);
        if (!validated.success) {
          errors.push(`Row ${i + 1}: ${validated.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
          continue;
        }
        try {
          const { companyId } = await resolveCompanyForRecord(validated.data.company, {
            id: user.id,
            name: user.name,
          });
          const item = await Person.create({ ...validated.data, companyId, ownerId: user.id });
          await attachPersonToOpenRequisition(String(item._id), validated.data.company, {
            companyId: String(companyId),
            actor: { id: user.id, name: user.name },
          });
          imported += 1;
        } catch (e) {
          errors.push(`Row ${i + 1}: ${e instanceof Error ? e.message : "Could not import this row."}`);
        }
      }
    }
    await logActivity({
      action: `Imported ${imported} ${kind}`,
      eventType: "import.completed",
      entityType: "import",
      actorId: user.id,
      actorName: user.name,
      details: `${imported} rows imported, ${errors.length} errors`,
      metadata: { kind, imported, errors: errors.length },
    });
    return ok({ imported, errors });
  } catch (e) {
    return mongooseError(e, "POST /api/import");
  }
}
