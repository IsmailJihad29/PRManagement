#!/usr/bin/env node
/**
 * Phase 1 migration — backfill Company records, link Person/Requisition
 * by companyId, migrate legacy Activity events to the structured schema,
 * and convert legacy Candidate.status into CandidateSubmission records.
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
 * NOTE: this script is standalone ESM and cannot import the TypeScript
 * lib/ files. normalizeCompanyName() below is a copy of lib/company.ts —
 * the vitest migration test asserts the two agree on every company name
 * in the backup.
 */
import mongoose from "mongoose";

const DRY_RUN = !process.argv.includes("--apply");
const URI = process.env.MONGODB_URI || process.argv.find((a) => a.startsWith("--uri="))?.slice(6);

// 24-hex strings are ObjectIds serialised as text (the old app stored
// Activity.entityId as a plain String — see the Phase 0 audit — so legacy
// event entityIds need casting before they can join to other collections).
const HEX24 = /^[0-9a-fA-F]{24}$/;

if (!URI) {
  console.error("MONGODB_URI is required (env var or --uri=<uri>). Refusing to run without an explicit target.");
  process.exit(2);
}

// --- copied from lib/company.ts (keep in sync) -----------------------------
function normalizeCompanyName(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
// ---------------------------------------------------------------------------

// Loose schemas (strict:false) so legacy documents pass through untouched.
const companySchema = new mongoose.Schema(
  {
    name: String,
    normalizedName: { type: String, unique: true },
    website: String,
    industry: String,
    location: String,
    source: String,
    relationshipStatus: String,
    ownerId: mongoose.Schema.Types.ObjectId,
    notes: String,
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: false, collection: "companies" }
);
const requisitionSchema = new mongoose.Schema({}, { strict: false, collection: "requisitions" });
const personSchema = new mongoose.Schema({}, { strict: false, collection: "people" });
const touchpointSchema = new mongoose.Schema({}, { strict: false, collection: "touchpoints" });
const candidateSchema = new mongoose.Schema({}, { strict: false, collection: "candidates" });
const submissionSchema = new mongoose.Schema(
  {
    candidateId: mongoose.Schema.Types.ObjectId,
    requisitionId: mongoose.Schema.Types.ObjectId,
    status: String,
    matchMethod: String,
    matchRationale: String,
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: false, collection: "candidatesubmissions" }
);
submissionSchema.index({ candidateId: 1, requisitionId: 1 }, { unique: true });
const activitySchema = new mongoose.Schema({}, { strict: false, collection: "activities" });

const Company = mongoose.model("Company", companySchema);
const Requisition = mongoose.model("Requisition", requisitionSchema);
const Person = mongoose.model("Person", personSchema);
const Touchpoint = mongoose.model("Touchpoint", touchpointSchema);
const Candidate = mongoose.model("Candidate", candidateSchema);
const CandidateSubmission = mongoose.model("CandidateSubmission", submissionSchema);
const Activity = mongoose.model("Activity", activitySchema);

function mapLegacyActionToEventType(action) {
  if (typeof action !== "string") return "record.updated";
  if (/^Moved to /.test(action)) return "requisition.stage_changed";
  if (/^Logged .* note/.test(action)) return "touchpoint.created";
  if (action === "Created task") return "task.created";
  if (action === "Completed task") return "task.completed";
  if (/^Imported /.test(action)) return "import.completed";
  if (/^Added requisition/.test(action)) return "requisition.created";
  if (/^Added contact/.test(action)) return "person.created";
  if (/^Added candidate/.test(action)) return "candidate.created";
  return "record.updated";
}

const CANDIDATE_STATUS_TO_SUBMISSION = {
  Shortlisted: "Shortlisted",
  "Sent as Referral": "CV Sent",
  Placed: "Hired",
  Rejected: "Rejected",
};

async function main() {
  console.log(`Phase 1 migration — ${DRY_RUN ? "DRY RUN (no writes)" : "APPLY"}`);
  console.log(`Target: ${URI.replace(/\/\/[^@]*@/, "//***@")}`);
  await mongoose.connect(URI);
  const report = {
    companiesCreated: 0,
    companiesExisting: 0,
    requisitionsLinked: 0,
    peopleLinked: 0,
    stageUpdatedAtBackfilled: 0,
    collectedAtBackfilled: 0,
    touchpointsOccurredAtBackfilled: 0,
    touchpointsCompanyLinked: 0,
    submissionsCreated: 0,
    submissionsExisting: 0,
    activityMigrated: 0,
    activityAlreadyMigrated: 0,
    activityIdsNormalized: 0,
    activityRelatedIdsSet: 0,
    warnings: [],
  };

  // 1. Companies — one per distinct company string (requisitions + people).
  const reqCompanies = await Requisition.distinct("company");
  const peopleCompanies = await Person.distinct("company");
  const distinctNames = [...new Set([...reqCompanies, ...peopleCompanies])].filter(Boolean);
  const byNormalized = new Map();
  for (const name of distinctNames) {
    const normalized = normalizeCompanyName(name);
    if (byNormalized.has(normalized)) {
      report.warnings.push(`"${name}" normalises to the same key as another company name; both map to one Company record.`);
      continue;
    }
    let company = await Company.findOne({ normalizedName: normalized });
    if (company) {
      report.companiesExisting += 1;
    } else {
      report.companiesCreated += 1;
      if (!DRY_RUN) {
        company = await Company.create({
          name: name.trim(),
          normalizedName: normalized,
          source: "Migration",
          relationshipStatus: "New",
          archivedAt: null,
        });
      } else {
        company = { _id: `dry-run:${normalized}` };
      }
    }
    byNormalized.set(normalized, company._id);
  }

  // 2. Link requisitions by companyId (+ backfill stageUpdatedAt/collectedAt).
  const reqs = await Requisition.find({}).lean();
  for (const r of reqs) {
    const companyId = byNormalized.get(normalizeCompanyName(r.company || ""));
    const set = {};
    if (!r.companyId && companyId && !String(companyId).startsWith("dry-run:")) set.companyId = companyId;
    if (!r.companyId && companyId) report.requisitionsLinked += 1;
    if (!r.stageUpdatedAt && r.updatedAt) {
      set.stageUpdatedAt = r.updatedAt;
      report.stageUpdatedAtBackfilled += 1;
    }
    if (!r.collectedAt && r.receivedDate) {
      set.collectedAt = r.receivedDate;
      report.collectedAtBackfilled += 1;
    }
    if (!DRY_RUN && Object.keys(set).length > 0) {
      await Requisition.updateOne({ _id: r._id }, { $set: set });
    }
  }

  // 3. Link people by companyId.
  const people = await Person.find({}).lean();
  for (const p of people) {
    const companyId = byNormalized.get(normalizeCompanyName(p.company || ""));
    if (!p.companyId && companyId) {
      report.peopleLinked += 1;
      if (!DRY_RUN && !String(companyId).startsWith("dry-run:")) {
        await Person.updateOne({ _id: p._id }, { $set: { companyId } });
      }
    }
  }

  // 4. Touchpoints — occurredAt from date; companyId from the linked
  // requisition (preferred) or person, resolved through the same
  // normalised-name map (the in-memory docs above are pre-link snapshots,
  // so resolve from the company NAME, not from their companyId field).
  const touchpoints = await Touchpoint.find({}).lean();
  const reqById = new Map(reqs.map((r) => [String(r._id), r]));
  const personById = new Map(people.map((p) => [String(p._id), p]));
  for (const t of touchpoints) {
    const set = {};
    if (!t.occurredAt && t.date) {
      set.occurredAt = t.date;
      report.touchpointsOccurredAtBackfilled += 1;
    }
    if (!t.companyId) {
      const req = t.requisitionId ? reqById.get(String(t.requisitionId)) : undefined;
      const person = t.personId ? personById.get(String(t.personId)) : undefined;
      const companyName = req?.company || person?.company;
      const companyId = companyName ? byNormalized.get(normalizeCompanyName(companyName)) : undefined;
      if (companyId && !String(companyId).startsWith("dry-run:")) {
        set.companyId = companyId;
        report.touchpointsCompanyLinked += 1;
      } else if (companyId) {
        report.touchpointsCompanyLinked += 1;
      }
    }
    if (!DRY_RUN && Object.keys(set).length > 0) {
      await Touchpoint.updateOne({ _id: t._id }, { $set: set });
    }
  }

  // 5. Candidates → CandidateSubmission (one per candidate+requisition).
  const candidates = await Candidate.find({}).lean();
  for (const c of candidates) {
    if (!c.requisitionId) continue;
    const existing = await CandidateSubmission.findOne({
      candidateId: c._id,
      requisitionId: c.requisitionId,
    });
    if (existing) {
      report.submissionsExisting += 1;
      continue;
    }
    report.submissionsCreated += 1;
    if (!DRY_RUN) {
      await CandidateSubmission.create({
        candidateId: c._id,
        requisitionId: c.requisitionId,
        status: CANDIDATE_STATUS_TO_SUBMISSION[c.status] || "Matched",
        matchMethod: "migrated-from-candidate-status",
        matchRationale:
          "Migrated from the legacy global Candidate.status. Referral and hire dates were not recorded before Phase 1, so they are unknown — not invented.",
        archivedAt: null,
      });
    }
  }

  // 6. Activity events — map legacy free-text actions to eventTypes, and
  // normalise the entity link. The old app stored Activity.entityId as a
  // plain String, so a legacy event's entityId does not join to the
  // requisition it describes (a string never equals an ObjectId in a
  // $in match). Cast it to ObjectId, and for stage-change events also set
  // relatedIds.requisitionId so the structured link exists. Both steps are
  // idempotent: an ObjectId entityId is left alone, and an event that
  // already has relatedIds is not rewritten.
  const events = await Activity.find({}).lean();
  for (const e of events) {
    const set = {};
    if (typeof e.entityId === "string" && HEX24.test(e.entityId)) {
      set.entityId = new mongoose.Types.ObjectId(e.entityId);
      report.activityIdsNormalized += 1;
    }
    const eventType = e.eventType || mapLegacyActionToEventType(e.action);
    if (!e.eventType) {
      set.eventType = eventType;
      report.activityMigrated += 1;
      if (!e.occurredAt && e.createdAt) set.occurredAt = e.createdAt;
      if (!e.actorName && typeof e.actor === "string" && e.actor) set.actorName = e.actor;
    } else {
      report.activityAlreadyMigrated += 1;
    }
    if (
      eventType === "requisition.stage_changed" &&
      !e.relatedIds?.requisitionId
    ) {
      set.relatedIds = { requisitionId: set.entityId ?? e.entityId };
      report.activityRelatedIdsSet += 1;
    }
    if (Object.keys(set).length > 0 && !DRY_RUN) {
      await Activity.updateOne({ _id: e._id }, { $set: set });
    }
  }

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
