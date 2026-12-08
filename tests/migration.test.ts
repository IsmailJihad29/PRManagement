import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { startTestDb, stopTestDb } from "./helpers";
import { seedBackup } from "../scripts/staging-db.mjs";

// Spawns the migration as a child process (3x), so this file is one
// describe block and relies on the 120s timeout from vitest.config.ts.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATE_SCRIPT = path.join(REPO_ROOT, "scripts", "migrate-phase1.mjs");

function runMigration(uri: string, mode: "--dry-run" | "--apply") {
  const result = spawnSync("node", [MIGRATE_SCRIPT, mode], {
    cwd: REPO_ROOT,
    env: { ...process.env, MONGODB_URI: uri },
    encoding: "utf8",
    timeout: 60000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("migration — dry-run idempotency against the Phase 0 backup", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];
  let uri: string;
  let candidateIds: mongoose.Types.ObjectId[] = [];
  let requisitionIds: mongoose.Types.ObjectId[] = [];

  beforeAll(async () => {
    ({ mongod, uri } = await startTestDb());

    // Seed the verified Phase 0 production backup.
    const counts = await seedBackup(uri);
    expect(counts).toEqual({
      requisitions: 12,
      people: 3,
      touchpoints: 1,
      candidates: 0,
      tasks: 0,
      activities: 5,
    });

    // Two legacy candidates (native driver: no app-schema validation),
    // each pointing at a different existing requisition, with the two
    // global statuses the migration must map to per-requisition ones.
    const db = mongoose.connection.db!;
    const reqs = await db.collection("requisitions").find({}).limit(2).toArray();
    expect(reqs).toHaveLength(2);
    requisitionIds = reqs.map((r) => r._id as mongoose.Types.ObjectId);
    const inserted = await db.collection("candidates").insertMany([
      { name: "Shortlisted Candidate", status: "Shortlisted", requisitionId: requisitionIds[0] },
      { name: "Referred Candidate", status: "Sent as Referral", requisitionId: requisitionIds[1] },
    ]);
    candidateIds = [inserted.insertedIds[0], inserted.insertedIds[1]];
  });

  afterAll(async () => {
    await stopTestDb(mongod);
  });

  it("dry-run reports what would change and writes nothing", async () => {
    const db = mongoose.connection.db!;
    const run = runMigration(uri, "--dry-run");
    expect(run.stderr, `migration stderr: ${run.stderr}`).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("companiesCreated: 12");
    expect(run.stdout).toContain("submissionsCreated: 2");
    expect(await db.collection("companies").countDocuments()).toBe(0);
    expect(await db.collection("candidatesubmissions").countDocuments()).toBe(0);
  });

  it("apply links companies, creates submissions, and migrates activity events", async () => {
    const db = mongoose.connection.db!;
    const run = runMigration(uri, "--apply");
    expect(run.stderr, `migration stderr: ${run.stderr}`).toBe("");
    expect(run.status).toBe(0);

    // 12 companies — one per distinct company string in the backup.
    expect(await db.collection("companies").countDocuments()).toBe(12);

    // Every requisition and every person now carries a companyId.
    expect(
      await db.collection("requisitions").countDocuments({ companyId: { $exists: true, $ne: null } }),
    ).toBe(12);
    expect(
      await db.collection("people").countDocuments({ companyId: { $exists: true, $ne: null } }),
    ).toBe(3);

    // Each test candidate has exactly one submission with the mapped status.
    const submissions = db.collection("candidatesubmissions");
    expect(await submissions.countDocuments()).toBe(2);
    const sub1 = await submissions.findOne({ candidateId: candidateIds[0] });
    expect(sub1).not.toBeNull();
    expect(sub1!.status).toBe("Shortlisted"); // "Shortlisted" → "Shortlisted"
    expect(String(sub1!.requisitionId)).toBe(String(requisitionIds[0]));
    const sub2 = await submissions.findOne({ candidateId: candidateIds[1] });
    expect(sub2).not.toBeNull();
    expect(sub2!.status).toBe("CV Sent"); // "Sent as Referral" → "CV Sent"
    expect(String(sub2!.requisitionId)).toBe(String(requisitionIds[1]));

    // All 5 legacy activity events now have an eventType:
    // 3 "Moved to …" → requisition.stage_changed, 2 "Logged … note" → touchpoint.created.
    const activities = db.collection("activities");
    expect(await activities.countDocuments({ eventType: { $exists: true, $ne: null } })).toBe(5);
    expect(await activities.countDocuments({ eventType: "requisition.stage_changed" })).toBe(3);
    expect(await activities.countDocuments({ eventType: "touchpoint.created" })).toBe(2);

    // Legacy entityIds were plain strings (the old app stored them that
    // way); the migration casts them to ObjectId so they join to the
    // requisition/touchpoint they describe, and stage events get the
    // structured relatedIds.requisitionId link.
    const migratedEvents = await activities.find({}).toArray();
    expect(migratedEvents).toHaveLength(5);
    for (const e of migratedEvents) {
      expect(e.entityId).toBeInstanceOf(mongoose.Types.ObjectId);
    }
    const stageEvents = migratedEvents.filter((e) => e.eventType === "requisition.stage_changed");
    expect(stageEvents).toHaveLength(3);
    for (const e of stageEvents) {
      expect(e.relatedIds?.requisitionId).toBeInstanceOf(mongoose.Types.ObjectId);
      expect(String(e.relatedIds.requisitionId)).toBe(String(e.entityId));
    }
    expect(run.stdout).toContain("activityIdsNormalized: 5");
    expect(run.stdout).toContain("activityRelatedIdsSet: 3");

    // The touchpoint got occurredAt backfilled from its date.
    const touchpoints = await db.collection("touchpoints").find({}).toArray();
    expect(touchpoints).toHaveLength(1);
    expect(touchpoints[0].occurredAt).toBeInstanceOf(Date);
  });

  it("a second apply changes nothing (idempotent)", async () => {
    const run = runMigration(uri, "--apply");
    expect(run.stderr, `migration stderr: ${run.stderr}`).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("companiesCreated: 0");
    expect(run.stdout).toContain("requisitionsLinked: 0");
    expect(run.stdout).toContain("submissionsCreated: 0");
    expect(run.stdout).toContain("activityMigrated: 0");
    expect(run.stdout).toContain("activityIdsNormalized: 0");
    expect(run.stdout).toContain("activityRelatedIdsSet: 0");
  });
});
