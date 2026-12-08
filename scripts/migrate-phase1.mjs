#!/usr/bin/env node
/**
 * Phase 1 migration — CLI wrapper around lib/migration.mjs.
 *
 * Usage:
 *   MONGODB_URI=<staging uri> node scripts/migrate-phase1.mjs --dry-run   (default: no writes)
 *   MONGODB_URI=<staging uri> node scripts/migrate-phase1.mjs --apply     (writes)
 *
 * Safety:
 * - Additive only. Never drops a collection, never deletes a document,
 *   never overwrites an existing value.
 * - Idempotent: running it twice changes nothing the second time.
 * - Every action is printed; the run ends with a summary of what changed
 *   (or what WOULD change in dry-run mode).
 * - Missing historical data is labelled "unknown" (matchRationale), never
 *   invented: migrated submissions get no referredAt/hireDate because the
 *   old records never stored them.
 *
 * The migration itself lives in lib/migration.mjs (shared with the
 * one-time POST /api/admin/migrate route). This file only parses args,
 * connects, prints the report, and disconnects.
 */
import mongoose from "mongoose";
import { runMigration } from "../lib/migration.mjs";

const DRY_RUN = !process.argv.includes("--apply");
const URI = process.env.MONGODB_URI || process.argv.find((a) => a.startsWith("--uri="))?.slice(6);

if (!URI) {
  console.error("MONGODB_URI is required (env var or --uri=<uri>). Refusing to run without an explicit target.");
  process.exit(2);
}

async function main() {
  console.log(`Phase 1 migration — ${DRY_RUN ? "DRY RUN (no writes)" : "APPLY"}`);
  console.log(`Target: ${URI.replace(/\/\/[^@]*@/, "//***@")}`);
  await mongoose.connect(URI);
  const report = await runMigration({ dryRun: DRY_RUN });
  console.log("--- migration report ---");
  for (const [k, v] of Object.entries(report)) {
    if (k === "warnings") continue;
    console.log(`${k}: ${v}`);
  }
  if (report.warnings.length > 0) {
    console.log("warnings:");
    for (const w of report.warnings) console.log(`  - ${w}`);
  }
  console.log(DRY_RUN ? "DRY RUN complete — no writes were made." : "APPLY complete.");
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("Migration failed:", e);
  process.exit(1);
});
