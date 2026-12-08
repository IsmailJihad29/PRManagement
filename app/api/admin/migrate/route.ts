import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { mongooseError, ok } from "@/lib/http";
import { parseJsonBody } from "@/lib/validation";
import { runMigration } from "@/lib/migration.mjs";

export const dynamic = "force-dynamic";

// ONE-TIME route for the Phase 1 migration. Remove this file (and the
// MIGRATION_KEY env var) once the migration has run on production.
//
// Protection is a header key, NOT session auth, so the route works while
// auth is paused — and middleware passes /api/admin/migrate through even
// if auth is re-enabled before the route is removed. The key is read from
// the environment AT REQUEST TIME (never at import time) and compared in
// constant time; a missing/unset key or a missing/mismatched header is a
// plain 403 with no information leaked. No key value is ever in this file.
function hasValidMigrationKey(req: NextRequest): boolean {
  const expected = process.env.MIGRATION_KEY;
  if (!expected) return false;
  const provided = req.headers.get("x-migration-key");
  if (!provided) return false;
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

// POST /api/admin/migrate — body { apply?: boolean }; default is dry-run.
// A missing, invalid, or malformed body is treated as {} (dry-run).
export async function POST(req: NextRequest) {
  if (!hasValidMigrationKey(req)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    const body = await parseJsonBody(req);
    const apply =
      typeof body === "object" && body !== null && (body as { apply?: unknown }).apply === true;
    await connectDB();
    const report = await runMigration({ dryRun: !apply });
    return ok({ mode: apply ? "apply" : "dry-run", report });
  } catch (e) {
    return mongooseError(e, "POST /api/admin/migrate");
  }
}
