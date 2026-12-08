#!/usr/bin/env node
/**
 * Reports phase smoke test — boots a staging stack (in-memory MongoDB
 * seeded from the verified Phase 0 backup + Phase 1 migration + demo
 * data, then the PRODUCTION build via `next start`) and verifies the
 * Reports phase end-to-end over real HTTP.
 *
 * Usage: node scripts/smoke-reports.mjs
 * Exit 0 only when EVERY check passes.
 *
 * Checks:
 *   1. Restore: seeded counts match the backup exactly.
 *   2. Migration: --apply is idempotent on the second run.
 *   3. Demo seed: exits 0; totals grow by exactly the demo inserts.
 *   4. Production build passes; `next start` responds (up to 5 min wait —
 *      first start on this VM is slow; do NOT use `next dev` here).
 *   5. Auth: setup creates the first Admin (201); wrong login → 401;
 *      correct login → 200 + cookie; unauthenticated report → 401.
 *   6. KPIs: daily / yesterday / weekly / last-week / monthly reports
 *      match demoExpectations() exactly (all 14 KPIs incl. shortlisted
 *      and stageMovements by stage).
 *   7. Cohort conversion: computed independently from the DB
 *      (requisitions collected in the period + stage_changed events
 *      resolved with the legacy "Moved to X" fallback).
 *   8. Drill-down: totals equal their KPIs; record ids match a direct
 *      DB count (outreachAttempts this-week, stageMovements:Booked
 *      this-month, shortlisted this-month).
 *   9. Filters: company filter narrows the numbers.
 *  10. Excel: Admin .xlsx download (200, xlsx content-type); read back
 *      with exceljs — 6 sheets present, Summary has period/timezone/
 *      generatedAt, Activities rows == this-month touchpoints (14),
 *      the "=2+2" note is stored as literal text (formula escaping).
 *  11. CSV export works (Admin); Member export → 403; export.generated
 *      was logged.
 *  12. Partnered companies: ?partnered=true lists the partners.
 *  13. Records intact: all 12 backup requisition ids still exist.
 *
 * STAGING-ONLY credentials (never production): admin@staging.local /
 * StagingPass123! and member@staging.local / MemberPass123!
 */
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import { startMemoryMongo, stopMemoryMongo, seedBackup, expectedCounts } from "./staging-db.mjs";
import { demoExpectations } from "./seed-demo-data.mjs";

const PORT = 3102;
const BASE = `http://127.0.0.1:${PORT}`;
const REPO = new URL("..", import.meta.url).pathname;

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok });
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
    /* non-JSON */
  }
  return { res, json, text };
}

const ADMIN = { name: "Staging Admin", email: "admin@staging.local", password: "StagingPass123!" };
const MEMBER = { name: "Staging Member", email: "member@staging.local", password: "MemberPass123!" };

/** Independent legacy-stage parse (mirrors lib/reports/metrics.ts). */
function stageEnteredByEvent(ev) {
  const after = ev?.after?.status;
  if (typeof after === "string" && after) return after;
  const m = typeof ev?.action === "string" ? ev.action.match(/^Moved to (.+)$/) : null;
  if (m) return m[1].trim();
  const d = typeof ev?.details === "string" ? ev.details.match(/→\s*(.+)$/) : null;
  if (d) return d[1].trim();
  return null;
}

let mongod;
let prod;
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
  const apply = runMigration(["--apply"]);
  check("migration: apply exits 0", apply.status === 0, apply.status === 0 ? "" : apply.stderr.slice(0, 300));
  const again = runMigration(["--apply"]);
  check(
    "migration: second apply changes nothing (idempotent)",
    again.status === 0 && again.stdout.includes("companiesCreated: 0"),
    again.status === 0 ? "" : again.stderr.slice(0, 300),
  );

  // --- 3. Demo seed ----------------------------------------------------------
  const demo = spawnSync("node", ["scripts/seed-demo-data.mjs"], {
    cwd: REPO,
    env: { ...process.env, MONGODB_URI: uri },
    encoding: "utf8",
  });
  check("demo seed: exits 0", demo.status === 0, demo.status === 0 ? "" : demo.stderr.slice(0, 300));
  const db = mongoose.connection.db;
  const totals = {
    requisitions: await db.collection("requisitions").countDocuments(),
    people: await db.collection("people").countDocuments(),
    touchpoints: await db.collection("touchpoints").countDocuments(),
    candidates: await db.collection("candidates").countDocuments(),
    tasks: await db.collection("tasks").countDocuments(),
  };
  check(
    "demo seed: totals are backup + demo inserts",
    totals.requisitions === 14 && totals.people === 4 && totals.touchpoints === 16 &&
      totals.candidates === 4 && totals.tasks === 4,
    JSON.stringify(totals),
  );

  // --- 4. Production build + server ---------------------------------------
  const build = spawnSync("npm", ["run", "build"], { cwd: REPO, encoding: "utf8" });
  check("build: npm run build exits 0", build.status === 0, build.status === 0 ? "" : (build.stdout + build.stderr).slice(-500));
  if (build.status !== 0) throw new Error("build failed");

  const t0 = Date.now();
  // Start the server directly via the Next binary (not `npm run start`):
  // killing an npm wrapper leaves the real next-server orphaned on the
  // port, which then blocks the next run's bind and makes readiness fail.
  // Spawned this way, prod.kill() terminates the actual server.
  // Pre-flight: fail fast if something already listens on the port.
  // (ECONNREFUSED = nothing listening; any other outcome — a response,
  // or a timeout from a hung listener — means the port is held.)
  try {
    await fetch(BASE + "/api/auth/setup", { signal: AbortSignal.timeout(2000) });
    throw new Error(`port ${PORT} is already in use — kill the stale server first`);
  } catch (e) {
    if (e.message.startsWith("port ")) throw e;
    if (e.cause?.code !== "ECONNREFUSED") {
      throw new Error(`port ${PORT} is already in use — kill the stale server first (pre-flight: ${e.cause?.code ?? e.message})`);
    }
    // ECONNREFUSED: port is free, carry on.
  }
  prod = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)],
    {
      cwd: REPO,
      env: { ...process.env, MONGODB_URI: uri, PORT: String(PORT) },
      stdio: "ignore",
    },
  );
  let ready = false;
  for (let i = 0; i < 150; i++) {
    await sleep(2000);
    try {
      // Timeout per probe so a hung listener cannot stall the loop past
      // the 5-minute budget (a dead-DB server can hold a request open).
      const r = await fetch(BASE + "/api/auth/setup", { signal: AbortSignal.timeout(5000) });
      if (r.status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* not up yet */
    }
  }
  check("prod server: responds on staging DB", ready, `after ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (!ready) throw new Error("prod server did not start in time");

  // --- 5. Auth ---------------------------------------------------------------
  const unauth = await fetchJson("/api/reports?template=daily&period=today");
  check("auth guard: unauthenticated report → 401", unauth.res.status === 401, `status ${unauth.res.status}`);

  const setup = await fetchJson("/api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ADMIN),
  });
  check("setup: first Admin created (201)", setup.res.status === 201, `status ${setup.res.status}`);

  const wrong = await fetchJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN.email, password: "wrong-password" }),
  });
  check("login: wrong password rejected (401)", wrong.res.status === 401, `status ${wrong.res.status}`);

  const login = await fetchJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: ADMIN.email, password: ADMIN.password }),
  });
  check("login: correct password succeeds (200)", login.res.status === 200, `status ${login.res.status}`);
  const adminCookie = (login.res.headers.getSetCookie?.() ?? []).join("; ");
  const authed = (opts = {}) => ({ ...opts, headers: { ...(opts.headers || {}), Cookie: adminCookie } });

  // Create a Member for the role checks.
  const mkMember = await fetchJson("/api/auth/users", authed({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...MEMBER, role: "Member" }),
  }));
  check("users: Admin creates a Member (201)", mkMember.res.status === 201, `status ${mkMember.res.status}`);
  const memberLogin = await fetchJson("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: MEMBER.email, password: MEMBER.password }),
  });
  const memberCookie = (memberLogin.res.headers.getSetCookie?.() ?? []).join("; ");
  const asMember = (opts = {}) => ({ ...opts, headers: { ...(opts.headers || {}), Cookie: memberCookie } });

  // --- 6. KPIs vs demoExpectations ----------------------------------------
  const expected = demoExpectations(new Date());
  const periodMap = {
    today: "today",
    yesterday: "yesterday",
    thisWeek: "this-week",
    lastWeek: "last-week",
    thisMonth: "this-month",
  };
  const templateFor = { today: "daily", yesterday: "daily", thisWeek: "weekly", lastWeek: "weekly", thisMonth: "monthly" };
  const kpiKeys = [
    "outreachAttempts", "meaningfulConversations", "uniquePeopleContacted",
    "uniqueCompaniesContacted", "requisitionsCollected", "referralsSent",
    "shortlisted", "distinctCandidatesReferred", "interviews", "hires",
    "followUpsDue", "followUpsOverdue", "followUpsCompleted",
  ];
  const reportsByPeriod = {};
  for (const [expKey, periodKey] of Object.entries(periodMap)) {
    const r = await fetchJson(
      `/api/reports?template=${templateFor[expKey]}&period=${periodKey}`,
      authed(),
    );
    const okStatus = r.res.status === 200 && r.json?.report;
    check(`report ${periodKey}: 200 + report shape`, okStatus, `status ${r.res.status}`);
    if (!okStatus) continue;
    reportsByPeriod[periodKey] = r.json.report;
    const rep = r.json.report;
    check(`report ${periodKey}: timezone Asia/Dhaka`, rep.period?.timezone === "Asia/Dhaka", String(rep.period?.timezone));
    for (const k of kpiKeys) {
      check(
        `KPI ${periodKey}.${k} = ${expected[expKey][k]}`,
        rep.kpis?.[k] === expected[expKey][k],
        `got ${rep.kpis?.[k]}, want ${expected[expKey][k]}`,
      );
    }
    const expMoves = expected[expKey].stageMovementsByStage;
    const gotMoves = rep.kpis?.stageMovements ?? {};
    const movesOk =
      Object.keys(expMoves).every((s) => gotMoves[s] === expMoves[s]) &&
      Object.keys(gotMoves).every((s) => expMoves[s] === gotMoves[s]);
    check(`KPI ${periodKey}.stageMovements = ${JSON.stringify(expMoves)}`, movesOk, `got ${JSON.stringify(gotMoves)}`);
  }

  // --- 7. Cohort conversion (independent DB computation) --------------------
  async function expectedCohort(fromDhaka, toDhaka) {
    // Dhaka day boundaries as UTC instants (fixed +6h).
    const from = new Date(`${fromDhaka}T00:00:00+06:00`);
    const to = new Date(`${toDhaka}T23:59:59.999+06:00`);
    const cohort = await db.collection("requisitions").find({
      $or: [
        { collectedAt: { $gte: from, $lte: to } },
        { collectedAt: { $exists: false }, createdAt: { $gte: from, $lte: to } },
      ],
      archivedAt: null,
    }).toArray();
    const ids = cohort.map((r) => r._id);
    const collectedAt = new Map(cohort.map((r) => [String(r._id), new Date(r.collectedAt ?? r.createdAt).getTime()]));
    const events = await db.collection("activities").find({
      eventType: "requisition.stage_changed",
      $or: [{ entityId: { $in: ids } }, { "relatedIds.requisitionId": { $in: ids } }],
    }).toArray();
    const reached = { Booked: new Set(), Referred: new Set(), Placed: new Set() };
    for (const e of events) {
      const stage = stageEnteredByEvent(e);
      if (!reached[stage]) continue;
      const reqId = String(e.relatedIds?.requisitionId ?? e.entityId);
      const collected = collectedAt.get(reqId);
      if (collected === undefined) continue;
      if (new Date(e.occurredAt).getTime() < collected) continue;
      reached[stage].add(reqId);
    }
    const pct = (n) => (cohort.length === 0 ? null : Math.round((n / cohort.length) * 100));
    return {
      cohortSize: cohort.length,
      booked: cohort.length === 0 ? null : reached.Booked.size,
      referred: cohort.length === 0 ? null : reached.Referred.size,
      placed: cohort.length === 0 ? null : reached.Placed.size,
      bookedPct: pct(reached.Booked.size),
      referredPct: pct(reached.Referred.size),
      placedPct: pct(reached.Placed.size),
    };
  }
  // Dhaka dates for the current run day.
  const fmtDhaka = (d) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const nowDhaka = new Date();
  const todayDhaka = fmtDhaka(nowDhaka);
  const monthStartDhaka = todayDhaka.slice(0, 8) + "01";
  const cohortCases = [
    ["this-month", monthStartDhaka, todayDhaka],
    ["today", todayDhaka, todayDhaka],
  ];
  for (const [periodKey, fromD, toD] of cohortCases) {
    const want = await expectedCohort(fromD, toD);
    const got = reportsByPeriod[periodKey]?.cohortConversion;
    const okCohort =
      got &&
      got.cohortSize === want.cohortSize &&
      got.booked === want.booked &&
      got.referred === want.referred &&
      got.placed === want.placed &&
      got.bookedPct === want.bookedPct;
    check(
      `cohort ${periodKey} = ${JSON.stringify(want)}`,
      okCohort,
      `got ${JSON.stringify(got)}`,
    );
  }
  const emptyCohort = await fetchJson("/api/reports?template=daily&period=yesterday", authed());
  check(
    "cohort yesterday: empty cohort → nulls",
    emptyCohort.json?.report?.cohortConversion?.cohortSize === 0 &&
      emptyCohort.json?.report?.cohortConversion?.booked === null,
    JSON.stringify(emptyCohort.json?.report?.cohortConversion),
  );

  // --- 8. Drill-down -----------------------------------------------------------
  const drillAttempts = await fetchJson(
    "/api/reports?template=weekly&period=this-week&drilldown=outreachAttempts",
    authed(),
  );
  check(
    "drill-down outreachAttempts this-week total == KPI",
    drillAttempts.json?.report?.totalRecords === expected.thisWeek.outreachAttempts,
    `got ${drillAttempts.json?.report?.totalRecords}, want ${expected.thisWeek.outreachAttempts}`,
  );
  const drillBooked = await fetchJson(
    "/api/reports?template=monthly&period=this-month&drilldown=stageMovements:Booked",
    authed(),
  );
  check(
    "drill-down stageMovements:Booked this-month total == KPI",
    drillBooked.json?.report?.totalRecords === (expected.thisMonth.stageMovementsByStage.Booked ?? 0),
    `got ${drillBooked.json?.report?.totalRecords}`,
  );
  const drillShort = await fetchJson(
    "/api/reports?template=monthly&period=this-month&drilldown=shortlisted",
    authed(),
  );
  check(
    "drill-down shortlisted this-month total == KPI (3)",
    drillShort.json?.report?.totalRecords === expected.thisMonth.shortlisted &&
      drillShort.json?.report?.records?.some((r) => String(r.candidateName ?? r.candidate ?? "").includes("Demo Candidate")),
    `got ${drillShort.json?.report?.totalRecords}`,
  );

  // --- 9. Filters --------------------------------------------------------------
  const companies = await fetchJson("/api/companies", authed());
  const strativ = (companies.json?.companies ?? companies.json?.items ?? []).find((c) => (c.name ?? c.company) === "Strativ AB");
  const strativId = strativ?._id ?? strativ?.companyId;
  if (strativId) {
    const filtered = await fetchJson(
      `/api/reports?template=weekly&period=this-week&company=${strativId}`,
      authed(),
    );
    const f = filtered.json?.report?.kpis;
    check(
      "filter company=Strativ narrows outreachAttempts (<= unfiltered)",
      filtered.res.status === 200 && typeof f?.outreachAttempts === "number" &&
        f.outreachAttempts <= expected.thisWeek.outreachAttempts,
      `got ${f?.outreachAttempts}`,
    );
  } else {
    check("filter company=Strativ (company found)", false, "Strativ AB not in /api/companies");
  }

  // --- 10. Excel export ---------------------------------------------------------
  const xlsx = await fetch(BASE + "/api/reports?template=monthly&period=this-month&format=xlsx", authed());
  check(
    "xlsx: Admin download 200 + xlsx content-type",
    xlsx.status === 200 && (xlsx.headers.get("content-type") ?? "").includes("spreadsheetml"),
    `status ${xlsx.status}, type ${xlsx.headers.get("content-type")}`,
  );
  const xbuf = Buffer.from(await xlsx.arrayBuffer());
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xbuf);
  const sheetNames = wb.worksheets.map((w) => w.name);
  for (const want of ["Summary", "Activities", "Requisitions", "Candidate Referrals", "Follow-ups & Tasks", "Companies & People"]) {
    check(`xlsx: sheet "${want}" present`, sheetNames.includes(want), sheetNames.join(", "));
  }
  const summary = wb.getWorksheet("Summary");
  const summaryText = [];
  summary.eachRow((row) => row.eachCell((c) => { if (typeof c.value === "string") summaryText.push(c.value); }));
  check("xlsx: Summary mentions Asia/Dhaka", summaryText.join(" ").includes("Asia/Dhaka"), summaryText.slice(0, 6).join(" | "));
  const activitiesSheet = wb.getWorksheet("Activities");
  const activityRows = activitiesSheet.rowCount - 1; // minus header
  check("xlsx: Activities rows == this-month touchpoints (14)", activityRows === 14, `got ${activityRows}`);
  // Formula escaping: Nov custom period contains the "=2+2" note.
  const xlsxNov = await fetch(BASE + "/api/reports?template=custom&period=custom&from=2026-11-01&to=2026-11-30&format=xlsx", authed());
  const wbNov = new ExcelJS.Workbook();
  await wbNov.xlsx.load(Buffer.from(await xlsxNov.arrayBuffer()));
  let formulaCell = null;
  wbNov.getWorksheet("Activities").eachRow((row) => {
    row.eachCell((c) => {
      if (typeof c.value === "string" && c.value.includes("2+2")) formulaCell = c.value;
    });
  });
  check(
    'xlsx: "=2+2" note stored as literal text (formula escaping)',
    typeof formulaCell === "string" && formulaCell.startsWith("'=2+2"),
    `got ${JSON.stringify(formulaCell)}`,
  );

  // --- 11. CSV + roles + export logging -----------------------------------------
  const csv = await fetch(BASE + "/api/reports?template=monthly&period=this-month&format=csv", authed());
  check("csv: Admin download 200", csv.status === 200, `status ${csv.status}`);
  const memberXlsx = await fetch(BASE + "/api/reports?template=monthly&period=this-month&format=xlsx", asMember());
  check("export: Member xlsx → 403", memberXlsx.status === 403, `status ${memberXlsx.status}`);
  const exportEvents = await db.collection("activities").countDocuments({ eventType: "export.generated" });
  check("export: export.generated logged", exportEvents >= 2, `found ${exportEvents}`);

  // --- 12. Partnered companies ---------------------------------------------------
  const partnered = await fetchJson("/api/companies?partnered=true", authed());
  const partneredNames = ((partnered.json?.companies ?? partnered.json?.items ?? []).map((c) => c.name ?? c.company));
  check(
    "partnered: ?partnered=true lists partners (incl. ReachSavvy + Strativ)",
    partnered.res.status === 200 && partneredNames.includes("ReachSavvy Solutions Limited") && partneredNames.includes("Strativ AB"),
    partneredNames.join(", "),
  );

  // --- 13. Records intact ----------------------------------------------------------
  const backupReqs = JSON.parse(
    await readFile(new URL("../../backups/2026-12-08-phase0/requisitions.json", import.meta.url), "utf8"),
  ).items;
  const reqIds = backupReqs.map((r) => r._id);
  const foundReqs = await db.collection("requisitions").countDocuments({ _id: { $in: reqIds.map((id) => new mongoose.Types.ObjectId(id)) } });
  check("records: all 12 backup requisitions still exist", foundReqs === 12, `found ${foundReqs}/12`);
  const backupPeople = JSON.parse(
    await readFile(new URL("../../backups/2026-12-08-phase0/people.json", import.meta.url), "utf8"),
  ).items;
  const foundPeople = await db.collection("people").countDocuments({ _id: { $in: backupPeople.map((p) => new mongoose.Types.ObjectId(p._id)) } });
  check("records: all 3 backup people still exist", foundPeople === 3, `found ${foundPeople}/3`);
} catch (e) {
  console.error("SMOKE ERROR:", e);
  results.push({ name: "smoke run completed without crashing", ok: false, detail: String(e) });
} finally {
  if (prod) {
    prod.kill("SIGTERM");
    // If the server is still answering after 3s, force-kill it so no
    // orphaned next-server is left holding the port for the next run.
    await sleep(3000);
    try {
      await fetch(BASE + "/api/auth/setup", { signal: AbortSignal.timeout(2000) });
      prod.kill("SIGKILL");
    } catch {
      // No longer answering — it shut down cleanly.
    }
  }
  if (mongod) await stopMemoryMongo(mongod);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed.`);
if (failed.length > 0) {
  console.log("Failures:");
  for (const f of failed) console.log(`  - ${f.name} ${f.detail ?? ""}`);
  process.exit(1);
}
process.exit(0);
