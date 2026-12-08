import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { startTestDb, stopTestDb } from "./helpers";
import { seedBackup } from "../scripts/staging-db.mjs";

// Route tests for the one-time POST /api/admin/migrate. Same seed as
// tests/migration.test.ts: the verified Phase 0 production backup
// (12 requisitions, 3 people, 1 touchpoint, 0 candidates, 5 activities).
//
// lib/mongodb.ts reads process.env.MONGODB_URI at import time, so the
// route module is imported dynamically AFTER startTestDb() has set the
// env var (see tests/helpers.ts warning). The key is read at REQUEST
// time, so the test key can be set in beforeAll. It is a fixture only,
// never a real secret.
type RouteModule = { POST?: (req: NextRequest) => Promise<Response> };

const TEST_KEY = "test-migration-key";
const URL = "http://localhost/api/admin/migrate";

function postRequest(body?: unknown, key?: string): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key !== undefined) headers["x-migration-key"] = key;
  const init: { method: string; headers: Record<string, string>; body?: string } = { method: "POST", headers };
  if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
  return new NextRequest(URL, init);
}

describe("POST /api/admin/migrate", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];
  let uri: string;
  let route: RouteModule;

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

    process.env.MIGRATION_KEY = TEST_KEY;
    route = (await import("@/app/api/admin/migrate/route")) as RouteModule;
    expect(route.POST).toBeTypeOf("function");
  });

  afterAll(async () => {
    delete process.env.MIGRATION_KEY;
    await stopTestDb(mongod);
  });

  it("403 with no x-migration-key header", async () => {
    const res = await route.POST!(postRequest({ apply: true }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden." });
  });

  it("403 with a wrong key", async () => {
    const res = await route.POST!(postRequest({ apply: true }, "wrong-key"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Forbidden." });
  });

  it("403 when MIGRATION_KEY is unset", async () => {
    delete process.env.MIGRATION_KEY;
    try {
      const res = await route.POST!(postRequest({ apply: true }, TEST_KEY));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "Forbidden." });
    } finally {
      process.env.MIGRATION_KEY = TEST_KEY;
    }
  });

  it("dry-run with explicit { apply: false } returns the plan and writes nothing", async () => {
    const db = mongoose.connection.db!;
    const res = await route.POST!(postRequest({ apply: false }, TEST_KEY));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.configured).toBe(true);
    expect(body.mode).toBe("dry-run");
    expect(body.report.companiesCreated).toBe(12);
    expect(body.report.requisitionsLinked).toBe(12);
    expect(body.report.peopleLinked).toBe(3);
    expect(body.report.activityMigrated).toBe(5);
    expect(await db.collection("companies").countDocuments()).toBe(0);
    expect(await db.collection("candidatesubmissions").countDocuments()).toBe(0);
    expect(
      await db.collection("requisitions").countDocuments({ companyId: { $exists: true, $ne: null } }),
    ).toBe(0);
  });

  it("dry-run with an empty body defaults to dry-run and writes nothing", async () => {
    const db = mongoose.connection.db!;
    const res = await route.POST!(postRequest(undefined, TEST_KEY));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe("dry-run");
    expect(body.report.companiesCreated).toBe(12);
    expect(await db.collection("companies").countDocuments()).toBe(0);
  });

  it("dry-run with a malformed body defaults to dry-run and writes nothing", async () => {
    const db = mongoose.connection.db!;
    const res = await route.POST!(postRequest("{not json", TEST_KEY));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe("dry-run");
    expect(body.report.companiesCreated).toBe(12);
    expect(await db.collection("companies").countDocuments()).toBe(0);
  });

  it("apply writes correctly", async () => {
    const db = mongoose.connection.db!;
    const res = await route.POST!(postRequest({ apply: true }, TEST_KEY));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe("apply");
    expect(body.report.companiesCreated).toBe(12);
    expect(body.report.requisitionsLinked).toBe(12);
    expect(body.report.peopleLinked).toBe(3);
    expect(body.report.activityMigrated).toBe(5);
    expect(body.report.activityIdsNormalized).toBe(5);
    expect(body.report.activityRelatedIdsSet).toBe(3);

    expect(await db.collection("companies").countDocuments()).toBe(12);
    expect(
      await db.collection("requisitions").countDocuments({ companyId: { $exists: true, $ne: null } }),
    ).toBe(12);
    expect(
      await db.collection("people").countDocuments({ companyId: { $exists: true, $ne: null } }),
    ).toBe(3);
    expect(await db.collection("activities").countDocuments({ eventType: { $exists: true, $ne: null } })).toBe(5);
    expect(await db.collection("activities").countDocuments({ eventType: "requisition.stage_changed" })).toBe(3);
    expect(await db.collection("activities").countDocuments({ eventType: "touchpoint.created" })).toBe(2);
    const touchpoints = await db.collection("touchpoints").find({}).toArray();
    expect(touchpoints).toHaveLength(1);
    expect(touchpoints[0].occurredAt).toBeInstanceOf(Date);
  });

  it("a second apply returns 0 changes everywhere", async () => {
    const res = await route.POST!(postRequest({ apply: true }, TEST_KEY));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mode).toBe("apply");
    const r = body.report;
    expect(r.companiesCreated).toBe(0);
    expect(r.companiesExisting).toBe(12);
    expect(r.requisitionsLinked).toBe(0);
    expect(r.peopleLinked).toBe(0);
    expect(r.stageUpdatedAtBackfilled).toBe(0);
    expect(r.collectedAtBackfilled).toBe(0);
    expect(r.touchpointsOccurredAtBackfilled).toBe(0);
    expect(r.touchpointsCompanyLinked).toBe(0);
    expect(r.submissionsCreated).toBe(0);
    expect(r.submissionsExisting).toBe(0);
    expect(r.activityMigrated).toBe(0);
    expect(r.activityAlreadyMigrated).toBe(5);
    expect(r.activityIdsNormalized).toBe(0);
    expect(r.activityRelatedIdsSet).toBe(0);
  });
});
