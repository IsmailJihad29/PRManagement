#!/usr/bin/env node
/**
 * Phase 1 smoke test — boots a staging stack (in-memory MongoDB seeded
 * from the verified Phase 0 backup + migration applied + `next dev`) and
 * exercises the app over real HTTP.
 *
 * Usage: node scripts/smoke-phase1.mjs
 * Exit 0 only when EVERY check passes.
 *
 * Checks:
 *   1. Restore: seeded counts match the backup exactly.
 *   2. Migration: --apply links everything; a second --apply changes nothing.
 *   3. Setup: first Admin creation works (staging-only credentials).
 *   4. Login: wrong password rejected (401); correct login succeeds.
 *   5. Auth guard: unauthenticated GET /api/requisitions (and others) → 401.
 *   6. Authenticated CRUD: create person/requisition/touchpoint/task, move stage.
 *   7. Archive-not-delete: archived requisition keeps archivedAt, stays
 *      fetchable by id, disappears from lists, and its touchpoints survive.
 *   8. Member role: member can read/create but DELETE → 403 and import → 403.
 *   9. Rate limit: 6th rapid failed login → 429.
 *  10. Records intact: all 12 backup requisition ids (and 3 people, 1
 *      touchpoint) still exist after everything; companies == 12.
 *
 * STAGING-ONLY credentials (never production): admin@staging.local /
 * StagingPass123! and member@staging.local / MemberPass123!
 */
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import { startMemoryMongo, stopMemoryMongo, seedBackup, expectedCounts } from "./staging-db.mjs";

const PORT = 3101;
const BASE = `http://127.0.0.1:${PORT}`;
const REPO = new URL("..", import.meta.url).pathname;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(path, opts = {}) {
  const res = await fetch(BASE + path, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON (should not happen for API routes) */
  }
  return { res, json, text };
}

let cookie = "";
function authed(opts = {}) {
  return { ...opts, headers: { ...(opts.headers || {}), Cookie: cookie } };
}

let mongod;
let dev;
try {
  // --- 1. Staging DB + restore -------------------------------------------
  const started = await startMemoryMongo();
  mongod = started.mongod;
  const uri = started.uri;
  const counts = await seedBackup(uri);
  const restoreOk = Object.entries(expectedCounts).every(([k, v]) => counts[k] === v);
  check("restore: seeded counts match the Phase 0 backup", restoreOk, JSON.stringify(counts));

  // --- 2. Migration --------------------------------------------------------
  const runMigration = (args) =>
    spawnSync("node", ["scripts/migrate-phase1.mjs", ...args], {
      cwd: REPO,
      env: { ...process.env, MONGODB_URI: uri },
      encoding: "utf8",
    });
  const dry = runMigration(["--dry-run"]);
  check("migration: dry-run exits 0 and plans 12 companies", dry.status === 0 && dry.stdout.includes("companiesCreated: 12"), dry.status === 0 ? "" : dry.stderr.slice(0, 300));
  const apply = runMigration(["--apply"]);
  check("migration: apply exits 0", apply.status === 0, apply.status === 0 ? "" : apply.stderr.slice(0, 300));
  const again = runMigration(["--apply"]);
  check(
    "migration: second apply changes nothing (idempotent)",
    again.status === 0 &&
      again.stdout.includes("companiesCreated: 0") &&
      again.stdout.includes("requisitionsLinked: 0") &&
      again.stdout.includes("activityMigrated: 0"),
    again.status === 0 ? "" : again.stderr.slice(0, 300)
  );

  // --- 3. Dev server -------------------------------------------------------
  dev = spawn("npm", ["run", "dev", "--", "-p", String(PORT)], {
    cwd: REPO,
    env: { ...process.env, MONGODB_URI: uri, PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(2000);
    try {
      const r = await fetch(BASE + "/api/auth/setup");
      if (r.status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* not up yet */
    }
  }
  check("dev server: responds on staging DB", ready);
  if (!ready) throw new Error("dev server did not start in time");

  // --- 4. Setup + login ----------------------------------------------------
  const setup = await fetchJson("/api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Staging Admin", email: "admin@staging.local", password: "StagingPass123!" }),
  });
  check("setup: first Admin created (201)", setup.res.status === 201, `status ${setup.res.status}`);
  const setupAgain = await fetchJson("/api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Second", email: "second@staging.local", password: "StagingPass123!" }),
  });
  check("setup: second setup rejected (409)", setupAgain.res.status === 409, `status ${setupAgain.res.status}`);

  const wrong = await fetchJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@staging.local", password: "wrong-password" }),
  });
  check("login: wrong password rejected (401)", wrong.res.status === 401, `status ${wrong.res.status}`);

  const login = await fetchJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@staging.local", password: "StagingPass123!" }),
  });
  const setCookie = login.res.headers.get("set-cookie") || "";
  cookie = setCookie.split(";")[0];
  check(
    "login: correct password succeeds + sets session cookie",
    login.res.status === 200 && cookie.startsWith("pr_session="),
    `status ${login.res.status}`
  );

  // --- 5. Auth guard ---------------------------------------------------------
  const unauth = await fetchJson("/api/requisitions");
  check("guard: unauthenticated GET /api/requisitions → 401", unauth.res.status === 401, `status ${unauth.res.status}`);
  const unauthActivity = await fetchJson("/api/activity");
  check("guard: unauthenticated GET /api/activity → 401", unauthActivity.res.status === 401, `status ${unauthActivity.res.status}`);
  const unauthCsv = await fetchJson("/api/reports?format=csv");
  check("guard: unauthenticated CSV export → 401", unauthCsv.res.status === 401, `status ${unauthCsv.res.status}`);

  // --- 6. Authenticated CRUD -------------------------------------------------
  const me = await fetchJson("/api/auth/me", authed());
  check("me: returns the staging Admin", me.res.status === 200 && me.json?.user?.role === "Admin", `status ${me.res.status}`);

  const person = await fetchJson(
    "/api/people",
    authed({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Smoke Person", company: "Smoke Co", connectionStatus: "Connecting" }),
    })
  );
  check(
    "crud: create person (201) + company auto-created",
    person.res.status === 201 && person.json?.item?.companyId,
    `status ${person.res.status}`
  );
  const personId = person.json?.item?._id;

  const req = await fetchJson(
    "/api/requisitions",
    authed({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company: "Smoke Co", role: "Smoke Engineer", source: "LinkedIn" }),
    })
  );
  check(
    "crud: create requisition (201) + companyId linked",
    req.res.status === 201 && req.json?.item?.companyId,
    `status ${req.res.status}`
  );
  const reqId = req.json?.item?._id;

  const tp = await fetchJson(
    "/api/touchpoints",
    authed({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "Phone Call", requisitionId: reqId, personId, notes: "Smoke call" }),
    })
  );
  check("crud: create touchpoint (201)", tp.res.status === 201, `status ${tp.res.status}`);
  const tpId = tp.json?.item?._id;

  const task = await fetchJson(
    "/api/tasks",
    authed({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Smoke task" }),
    })
  );
  check("crud: create task (201)", task.res.status === 201, `status ${task.res.status}`);

  const moved = await fetchJson(
    `/api/requisitions/${reqId}`,
    authed({
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Contacting" }),
    })
  );
  check("crud: move stage to Contacting", moved.res.status === 200 && moved.json?.item?.status === "Contacting", `status ${moved.res.status}`);

  const badPut = await fetchJson(
    `/api/requisitions/${reqId}`,
    authed({
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Closed" }),
    })
  );
  check("validation: close without a reason rejected (400)", badPut.res.status === 400, `status ${badPut.res.status}`);

  const closed = await fetchJson(
    `/api/requisitions/${reqId}`,
    authed({
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Closed", closeReason: "Smoke test close" }),
    })
  );
  check("validation: close with a reason succeeds", closed.res.status === 200, `status ${closed.res.status}`);

  // --- 7. Archive-not-delete ---------------------------------------------------
  const archived = await fetchJson(`/api/requisitions/${reqId}`, authed({ method: "DELETE" }));
  check("archive: DELETE archives (200, archived:true)", archived.res.status === 200 && archived.json?.archived === true, `status ${archived.res.status}`);

  const list = await fetchJson("/api/requisitions", authed());
  const stillListed = (list.json?.items || []).some((r) => r._id === reqId);
  check("archive: archived requisition hidden from lists", !stillListed, `listed=${stillListed}`);

  const byId = await fetchJson(`/api/requisitions/${reqId}`, authed());
  check(
    "archive: archived requisition still fetchable by id with archivedAt",
    byId.res.status === 200 && !!byId.json?.item?.archivedAt,
    `status ${byId.res.status}`
  );

  const tps = await fetchJson(`/api/touchpoints?requisitionId=${reqId}`, authed());
  check(
    "archive: touchpoints survive the requisition archive",
    (tps.json?.items || []).some((t) => t._id === tpId),
    `found=${(tps.json?.items || []).length}`
  );

  const restored = await fetchJson(`/api/requisitions/${reqId}/restore`, authed({ method: "POST" }));
  check("restore: Admin can un-archive", restored.res.status === 200 && !restored.json?.item?.archivedAt, `status ${restored.res.status}`);

  // --- 8. Member role ------------------------------------------------------------
  const member = await fetchJson(
    "/api/auth/users",
    authed({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Staging Member", email: "member@staging.local", password: "MemberPass123!", role: "Member" }),
    })
  );
  check("users: Admin creates a Member (201)", member.res.status === 201, `status ${member.res.status}`);

  const memberLogin = await fetchJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "member@staging.local", password: "MemberPass123!" }),
  });
  const memberCookie = (memberLogin.res.headers.get("set-cookie") || "").split(";")[0];
  const asMember = (opts = {}) => ({ ...opts, headers: { ...(opts.headers || {}), Cookie: memberCookie } });

  const memberRead = await fetchJson("/api/requisitions", asMember());
  check("member: can read requisitions", memberRead.res.status === 200, `status ${memberRead.res.status}`);

  const memberDelete = await fetchJson(`/api/requisitions/${reqId}`, asMember({ method: "DELETE" }));
  check("member: DELETE forbidden (403)", memberDelete.res.status === 403, `status ${memberDelete.res.status}`);

  const memberImport = await fetchJson(
    "/api/import",
    asMember({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "requisitions", rows: [{ company: "X", role: "Y" }] }),
    })
  );
  check("member: import forbidden (403)", memberImport.res.status === 403, `status ${memberImport.res.status}`);

  const memberCsv = await fetchJson("/api/reports?format=csv", asMember());
  check("member: CSV export forbidden (403)", memberCsv.res.status === 403, `status ${memberCsv.res.status}`);

  const memberUsers = await fetchJson("/api/auth/users", asMember());
  check("member: user list forbidden (403)", memberUsers.res.status === 403, `status ${memberUsers.res.status}`);

  // --- 9. Rate limit ------------------------------------------------------------
  let rateLimited = false;
  for (let i = 0; i < 6; i++) {
    const r = await fetchJson("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@staging.local", password: "wrong-again" }),
    });
    if (r.res.status === 429) rateLimited = true;
  }
  check("rate limit: 6th rapid failed login → 429", rateLimited);

  // --- 10. Records intact ----------------------------------------------------------
  const db = mongoose.connection.db;
  const backupReqs = JSON.parse(
    await readFile(new URL("../../backups/2026-12-08-phase0/requisitions.json", import.meta.url), "utf8")
  ).items;
  const reqIds = backupReqs.map((r) => r._id);
  const foundReqs = await db.collection("requisitions").countDocuments({ _id: { $in: reqIds.map((id) => new mongoose.Types.ObjectId(id)) } });
  check("records: all 12 backup requisitions still exist", foundReqs === 12, `found ${foundReqs}/12`);
  const companies = await db.collection("companies").countDocuments();
  check("records: 12 companies + 1 smoke company", companies === 13, `found ${companies}`);
  const people = await db.collection("people").countDocuments();
  check("records: 3 backup people + 1 smoke person", people === 4, `found ${people}`);
  const touchpoints = await db.collection("touchpoints").countDocuments();
  check("records: 1 backup touchpoint + 1 smoke touchpoint", touchpoints === 2, `found ${touchpoints}`);
  const activity = await db.collection("activities").countDocuments();
  check("records: activity log grew (5 backup + new events)", activity > 5, `found ${activity}`);
} catch (e) {
  console.error("SMOKE ERROR:", e);
  results.push({ name: "smoke run completed without crashing", ok: false, detail: String(e) });
} finally {
  if (dev) dev.kill("SIGTERM");
  if (mongod) await stopMemoryMongo(mongod);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed.`);
if (failed.length > 0) {
  console.log("Failures:");
  for (const f of failed) console.log(`  - ${f.name} ${f.detail}`);
  process.exit(1);
}
process.exit(0);
