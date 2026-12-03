import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, logActivity } from "@/lib/models";

export const dynamic = "force-dynamic";

// CSV import — the dashboard parses the CSV in the browser and sends
// plain JSON rows here. Only whitelisted fields are accepted, at most
// 200 rows per import, so a bad file can never corrupt the database.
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
    const body = await req.json();
    const kind = body.kind;
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 200) : [];
    if (!["requisitions", "people"].includes(kind) || rows.length === 0) {
      return NextResponse.json({ error: "kind must be requisitions or people, with at least 1 row" }, { status: 400 });
    }
    let imported = 0;
    const errors: string[] = [];
    if (kind === "requisitions") {
      for (let i = 0; i < rows.length; i++) {
        const row = pick(rows[i], REQ_FIELDS);
        if (!row.company || !row.role) {
          errors.push(`Row ${i + 1}: company and role are required`);
          continue;
        }
        if (typeof row.skills === "string") row.skills = row.skills.split(",").map((s: string) => s.trim()).filter(Boolean);
        if (typeof row.tags === "string") row.tags = row.tags.split(",").map((s: string) => s.trim()).filter(Boolean);
        if (row.headcount) row.headcount = Number(row.headcount) || 1;
        try {
          await Requisition.create(row);
          imported += 1;
        } catch (e) {
          errors.push(`Row ${i + 1}: ${String(e)}`);
        }
      }
    } else {
      for (let i = 0; i < rows.length; i++) {
        const row = pick(rows[i], PEOPLE_FIELDS);
        if (!row.name || !row.company) {
          errors.push(`Row ${i + 1}: name and company are required`);
          continue;
        }
        try {
          await Person.create(row);
          imported += 1;
        } catch (e) {
          errors.push(`Row ${i + 1}: ${String(e)}`);
        }
      }
    }
    await logActivity({
      action: `Imported ${imported} ${kind}`,
      entityType: "import",
      details: `${imported} rows imported, ${errors.length} errors`,
    });
    return NextResponse.json({ configured: true, imported, errors });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
