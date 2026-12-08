/**
 * Reports phase tests — period boundaries, frozen metric definitions,
 * filter correctness, drill-down id equality, cohort conversion and
 * the rewritten /api/reports + extended /api/companies routes.
 *
 * Fixture uses FIXED Dhaka dates relative to a fixed `now`:
 *   now = 2026-12-08T04:00:00Z == Tue 8 Dec 2026, 10:00 Dhaka.
 * (Dhaka = UTC+6, so a Dhaka 09:00 time is 03:00Z the same day.)
 * Route-level count assertions always use explicit custom periods so
 * they never depend on the real clock; clock-relative keys (today,
 * this-week, ...) are asserted through resolvePeriod with the fixed now.
 *
 * lib/mongodb.ts reads MONGODB_URI at import time, so route modules are
 * imported dynamically, after startTestDb() — see tests/helpers.ts and
 * tests/authGuard.test.ts. The lib/reports modules themselves only pull
 * in mongoose / next/server and are safe to import statically.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { startTestDb, stopTestDb } from "./helpers";
import {
  Activity,
  Candidate,
  CandidateSubmission,
  Company,
  Person,
  Requisition,
  Task,
  Touchpoint,
} from "@/lib/models";
import { resolvePeriod } from "@/lib/reports/periods";
import { parseReportParams } from "@/lib/reports/filters";
import { buildTrend, computeCohortConversion, computeKpis, stageEnteredByEvent } from "@/lib/reports/metrics";
import { getDrilldown } from "@/lib/reports/drilldown";
import { applyFilters } from "@/lib/reports/filters";

// Fixed clock: Tue 8 Dec 2026, 10:00 Dhaka.
const NOW = new Date("2026-12-08T04:00:00.000Z");
// Dhaka 09:00 Dec 8 == 03:00Z; Dhaka 15:00 Dec 7 == 09:00Z Dec 7, etc.
const T = (s: string) => new Date(s);

type RouteModule = { GET?: (req: NextRequest) => Promise<Response> };

describe("reports", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];
  let reportsRoute: RouteModule;
  let companiesRoute: RouteModule;
  let adminToken = "";
  let memberToken = "";
  let sessionCookieName = "pr_session";

  // Fixture ids (kept for drill-down assertions).
  let acmeId: mongoose.Types.ObjectId;
  let betaId: mongoose.Types.ObjectId;
  let aliceId: mongoose.Types.ObjectId;
  let bobId: mongoose.Types.ObjectId;
  let r1Id: mongoose.Types.ObjectId;
  let r2Id: mongoose.Types.ObjectId;
  let r3Id: mongoose.Types.ObjectId;
  let t1Id: mongoose.Types.ObjectId;
  let t2Id: mongoose.Types.ObjectId;
  let t3Id: mongoose.Types.ObjectId;
  let a1Id: mongoose.Types.ObjectId;

  beforeAll(async () => {
    // These tests assert role-based behaviour (unauthenticated → 401,
    // Member export → 403), which only holds when auth is ENABLED.
    // (Auth is paused by default since 2026-12-08; isAuthEnabled reads
    // the env at call time, so setting it here covers the whole file.)
    process.env.AUTH_ENABLED = "true";
    ({ mongod } = await startTestDb());

    const acme = await Company.create({ name: "Acme Ltd", normalizedName: "acme ltd", relationshipStatus: "Active Partner" });
    const beta = await Company.create({ name: "Beta Co", normalizedName: "beta co", relationshipStatus: "New" });
    acmeId = acme._id as mongoose.Types.ObjectId;
    betaId = beta._id as mongoose.Types.ObjectId;

    const alice = await Person.create({ name: "Alice", company: "Acme Ltd", companyId: acmeId, connectionStatus: "Connected" });
    const bob = await Person.create({ name: "Bob", company: "Beta Co", companyId: betaId, connectionStatus: "To Contact" });
    aliceId = alice._id as mongoose.Types.ObjectId;
    bobId = bob._id as mongoose.Types.ObjectId;

    const r1 = await Requisition.create({
      company: "Acme Ltd", companyId: acmeId, role: "Backend Developer", source: "Facebook",
      status: "Booked", priority: "High", primaryPersonId: aliceId,
      collectedAt: T("2026-12-08T02:00:00.000Z"), receivedDate: T("2026-12-08T02:00:00.000Z"),
    });
    const r2 = await Requisition.create({
      company: "Beta Co", companyId: betaId, role: "UI Designer", source: "WhatsApp",
      status: "New", priority: "Medium", primaryPersonId: bobId,
      collectedAt: T("2026-12-07T03:00:00.000Z"), receivedDate: T("2026-12-07T03:00:00.000Z"),
    });
    const r3 = await Requisition.create({
      company: "Acme Ltd", companyId: acmeId, role: "Project Manager", source: "LinkedIn",
      status: "Referred", priority: "Medium", primaryPersonId: aliceId,
      collectedAt: T("2026-12-01T02:00:00.000Z"), receivedDate: T("2026-12-01T02:00:00.000Z"),
    });
    r1Id = r1._id as mongoose.Types.ObjectId;
    r2Id = r2._id as mongoose.Types.ObjectId;
    r3Id = r3._id as mongoose.Types.ObjectId;

    const t1 = await Touchpoint.create({
      personId: aliceId, companyId: acmeId, requisitionId: r1Id, type: "WhatsApp",
      direction: "Outbound", occurredAt: T("2026-12-08T03:00:00.000Z"), date: T("2026-12-08T03:00:00.000Z"),
      outcome: "Interested", replyStatus: "Waiting for reply", notes: "Alice is interested",
    });
    // Legacy touchpoint: NO direction recorded.
    const t2 = await Touchpoint.create({
      personId: aliceId, companyId: acmeId, requisitionId: r1Id, type: "Phone Call",
      occurredAt: T("2026-12-08T03:30:00.000Z"), date: T("2026-12-08T03:30:00.000Z"),
      outcome: "Connected", replyStatus: "Replied", notes: "Spoke to Alice",
    });
    // Inbound — must NOT count as an outreach attempt.
    const t3 = await Touchpoint.create({
      personId: bobId, companyId: betaId, requisitionId: r2Id, type: "Email",
      direction: "Inbound", occurredAt: T("2026-12-08T04:30:00.000Z"), date: T("2026-12-08T04:30:00.000Z"),
      outcome: "Connected", replyStatus: "Waiting for reply", notes: "Bob replied",
    });
    await Touchpoint.create({
      personId: bobId, companyId: betaId, requisitionId: r2Id, type: "WhatsApp",
      direction: "Outbound", occurredAt: T("2026-12-07T09:00:00.000Z"), date: T("2026-12-07T09:00:00.000Z"),
      outcome: "No answer", replyStatus: "No reply yet", notes: "No answer",
    });
    await Touchpoint.create({
      personId: aliceId, companyId: acmeId, requisitionId: r3Id, type: "Meeting",
      direction: "Outbound", occurredAt: T("2026-12-01T05:00:00.000Z"), date: T("2026-12-01T05:00:00.000Z"),
      outcome: "Meeting booked", replyStatus: "Replied", notes: "Met Alice",
    });
    t1Id = t1._id as mongoose.Types.ObjectId;
    t2Id = t2._id as mongoose.Types.ObjectId;
    t3Id = t3._id as mongoose.Types.ObjectId;

    const a1 = await Activity.create({
      action: "Moved to Booked", eventType: "requisition.stage_changed", entityType: "requisition",
      entityId: r1Id, entityLabel: "Acme Ltd · Backend Developer",
      occurredAt: T("2026-12-08T02:30:00.000Z"),
      before: { status: "New" }, after: { status: "Booked" },
      relatedIds: { requisitionId: r1Id },
    });
    await Activity.create({
      action: "Moved to Referred", eventType: "requisition.stage_changed", entityType: "requisition",
      entityId: r3Id, entityLabel: "Acme Ltd · Project Manager",
      occurredAt: T("2026-12-03T02:00:00.000Z"),
      before: { status: "Shortlisting" }, after: { status: "Referred" },
      relatedIds: { requisitionId: r3Id },
    });
    await Activity.create({
      action: "Moved to Contacting", eventType: "requisition.stage_changed", entityType: "requisition",
      entityId: r2Id, entityLabel: "Beta Co · UI Designer",
      occurredAt: T("2026-12-07T04:00:00.000Z"),
      before: { status: "New" }, after: { status: "Contacting" },
      relatedIds: { requisitionId: r2Id },
    });
    a1Id = a1._id as mongoose.Types.ObjectId;

    const c1 = await Candidate.create({ name: "Karim", status: "Shortlisted" });
    const c2 = await Candidate.create({ name: "Nadia", status: "Shortlisted" });
    await CandidateSubmission.create({
      candidateId: c1._id, requisitionId: r1Id, status: "CV Sent",
      referredAt: T("2026-12-08T03:00:00.000Z"),
      interviewEvents: [{ date: T("2026-12-08T06:00:00.000Z"), round: "Screening" }],
    });
    await CandidateSubmission.create({
      candidateId: c2._id, requisitionId: r1Id, status: "Interview",
      referredAt: T("2026-12-07T03:00:00.000Z"),
      interviewEvents: [
        { date: T("2026-12-07T06:00:00.000Z"), round: "Screening" },
        { date: T("2026-12-08T07:00:00.000Z"), round: "Technical" },
      ],
      offerDate: T("2026-12-08T08:00:00.000Z"),
    });
    await CandidateSubmission.create({
      candidateId: c1._id, requisitionId: r3Id, status: "Hired",
      referredAt: T("2026-12-02T03:00:00.000Z"),
      hireDate: T("2026-12-08T09:00:00.000Z"),
    });

    await Task.create({ title: "Call Alice", dueDate: T("2026-12-08T04:00:00.000Z"), status: "Open", priority: "High" });
    await Task.create({ title: "Follow up Beta", dueDate: T("2026-12-06T04:00:00.000Z"), status: "Open" });
    await Task.create({
      title: "Send CVs", dueDate: T("2026-12-07T04:00:00.000Z"), status: "Done",
      completedAt: T("2026-12-08T05:00:00.000Z"),
    });
    await Task.create({ title: "Prep interview", dueDate: T("2026-12-10T04:00:00.000Z"), status: "Open" });

    // Users + sessions for the route tests.
    const { hashPassword, createSession } = await import("@/lib/auth");
    const { User } = await import("@/lib/models");
    const { SESSION_COOKIE } = await import("@/lib/constants");
    sessionCookieName = SESSION_COOKIE;
    const admin = await User.create({
      name: "Admin", email: "admin@example.com",
      passwordHash: await hashPassword("admin-password"), role: "Admin", isActive: true,
    });
    const member = await User.create({
      name: "Member", email: "member@example.com",
      passwordHash: await hashPassword("member-password"), role: "Member", isActive: true,
    });
    ({ token: adminToken } = await createSession(String(admin._id)));
    ({ token: memberToken } = await createSession(String(member._id)));

    reportsRoute = (await import("@/app/api/reports/route")) as RouteModule;
    companiesRoute = (await import("@/app/api/companies/route")) as RouteModule;
  });

  afterAll(async () => {
    delete process.env.AUTH_ENABLED;
    await stopTestDb(mongod);
  });

  /** Parse params for a custom range and build matches (fixed clock). */
  async function matchesFor(from: string, to: string, extra = "") {
    const parsed = parseReportParams(
      new URLSearchParams(`period=custom&from=${from}&to=${to}${extra}`),
      NOW,
    );
    return { parsed, matches: await applyFilters(parsed) };
  }

  function authHeaders(token: string) {
    return { cookie: `${sessionCookieName}=${token}` };
  }

  async function getReport(url: string, token = memberToken) {
    const res = await reportsRoute.GET!(new NextRequest(url, { headers: authHeaders(token) }));
    const body = await res.json();
    return { res, body };
  }

  // --- Period boundaries -------------------------------------------------
  describe("periods (Dhaka wall time)", () => {
    it("today is one Dhaka day, 00:00 → 23:59:59.999", () => {
      const p = resolvePeriod("today", NOW);
      expect(p.key).toBe("today");
      expect(p.label).toBe("Today, 8 Dec 2026");
      expect(p.from.toISOString()).toBe("2026-12-07T18:00:00.000Z");
      expect(p.to.toISOString()).toBe("2026-12-08T17:59:59.999Z");
      expect(p.timezone).toBe("Asia/Dhaka");
    });

    it("yesterday is the previous Dhaka day", () => {
      const p = resolvePeriod("yesterday", NOW);
      expect(p.label).toBe("Yesterday, 7 Dec 2026");
      expect(p.from.toISOString()).toBe("2026-12-06T18:00:00.000Z");
      expect(p.to.toISOString()).toBe("2026-12-07T17:59:59.999Z");
    });

    it("this-week starts Sunday and ends Saturday (Dhaka)", () => {
      const p = resolvePeriod("this-week", NOW);
      expect(p.label).toBe("This week, 6–12 Dec 2026");
      expect(p.from.toISOString()).toBe("2026-12-05T18:00:00.000Z");
      expect(p.to.toISOString()).toBe("2026-12-12T17:59:59.999Z");
    });

    it("last-week is the previous Sunday–Saturday", () => {
      const p = resolvePeriod("last-week", NOW);
      expect(p.label).toBe("Last week, 29 Nov–5 Dec 2026");
      expect(p.from.toISOString()).toBe("2026-11-28T18:00:00.000Z");
      expect(p.to.toISOString()).toBe("2026-12-05T17:59:59.999Z");
    });

    it("this-month and last-month span whole months, incl. month/year ends", () => {
      const thisMonth = resolvePeriod("this-month", NOW);
      expect(thisMonth.label).toBe("This month, December 2026");
      expect(thisMonth.from.toISOString()).toBe("2026-11-30T18:00:00.000Z");
      expect(thisMonth.to.toISOString()).toBe("2026-12-31T17:59:59.999Z");
      const lastMonth = resolvePeriod("last-month", NOW);
      expect(lastMonth.label).toBe("Last month, November 2026");
      expect(lastMonth.from.toISOString()).toBe("2026-10-31T18:00:00.000Z");
      expect(lastMonth.to.toISOString()).toBe("2026-11-30T17:59:59.999Z");
      // A January `now` must roll last-month back to December of the prior year.
      const jan = resolvePeriod("last-month", new Date("2027-01-15T04:00:00.000Z"));
      expect(jan.label).toBe("Last month, December 2026");
      expect(jan.from.toISOString()).toBe("2026-11-30T18:00:00.000Z");
      expect(jan.to.toISOString()).toBe("2026-12-31T17:59:59.999Z");
    });

    it("custom range is inclusive on both Dhaka days", () => {
      const p = resolvePeriod("custom", NOW, "2026-12-07", "2026-12-08");
      expect(p.label).toBe("Custom, 7–8 Dec 2026");
      expect(p.from.toISOString()).toBe("2026-12-06T18:00:00.000Z");
      expect(p.to.toISOString()).toBe("2026-12-08T17:59:59.999Z");
    });

    it("custom rejects impossible dates and from > to", () => {
      expect(() => resolvePeriod("custom", NOW, "2026-02-30", "2026-03-01")).toThrow();
      expect(() => resolvePeriod("custom", NOW, "2026-12-08", "2026-12-07")).toThrow("from must be on or before to");
    });
  });

  // --- Metric definitions --------------------------------------------------
  describe("metrics for 8 Dec 2026 (custom single-day period)", () => {
    it("counts attempts vs meaningful conversations per the frozen definitions", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const kpis = await computeKpis(parsed.period, matches);
      // T1 Outbound + T2 legacy (no direction) count; T3 Inbound does not.
      expect(kpis.outreachAttempts).toBe(2);
      // T1 Interested + T2 Connected + T3 Connected; "No answer" never counts.
      expect(kpis.meaningfulConversations).toBe(3);
      expect(kpis.uniquePeopleContacted).toBe(2);
      expect(kpis.uniqueCompaniesContacted).toBe(2);
      expect(kpis.requisitionsCollected).toBe(1);
      expect(kpis.stageMovements).toEqual({ Booked: 1 });
      expect(kpis.stageMovementsTotal).toBe(1);
      expect(kpis.referralsSent).toBe(1);
      expect(kpis.distinctCandidatesReferred).toBe(1);
      expect(kpis.distinctRequisitionsReferred).toBe(1);
      // Interviews count EVENTS: S1's Dec 8 event + S2's Dec 8 event.
      expect(kpis.interviews).toBe(2);
      expect(kpis.offers).toBe(1);
      expect(kpis.hires).toBe(1);
      expect(kpis.followUpsDue).toBe(1);
      expect(kpis.followUpsOverdue).toBe(1);
      expect(kpis.followUpsCompleted).toBe(1);
      expect(kpis.waitingForReply).toBe(2);
    });

    it("stage movements come from events, not current stage", async () => {
      // R3 is CURRENTLY Referred, but its Referred event was 3 Dec — outside
      // the 6–12 Dec week, so this week must NOT report a Referred movement.
      const { parsed, matches } = await matchesFor("2026-12-06", "2026-12-12");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.stageMovements).toEqual({ Booked: 1, Contacting: 1 });
      expect(kpis.requisitionsCollected).toBe(2);
      expect(kpis.outreachAttempts).toBe(3); // T1, T2, T4 (T3 inbound excluded)
      expect(kpis.meaningfulConversations).toBe(3);
      expect(kpis.referralsSent).toBe(2);
    });

    it("last week (29 Nov–5 Dec) sees the Dec 1–3 activity only", async () => {
      const { parsed, matches } = await matchesFor("2026-11-29", "2026-12-05");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.requisitionsCollected).toBe(1);
      expect(kpis.stageMovements).toEqual({ Referred: 1 });
      expect(kpis.outreachAttempts).toBe(1);
      expect(kpis.meaningfulConversations).toBe(1);
      expect(kpis.referralsSent).toBe(1);
    });

    it("follow-up due vs overdue vs completed are distinct", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const due = await getDrilldown("followUpsDue", parsed.period, matches, 1, 50);
      const overdue = await getDrilldown("followUpsOverdue", parsed.period, matches, 1, 50);
      const completed = await getDrilldown("followUpsCompleted", parsed.period, matches, 1, 50);
      expect(due.records.map((r) => r.title)).toEqual(["Call Alice"]);
      expect(overdue.records.map((r) => r.title)).toEqual(["Follow up Beta"]);
      expect(completed.records.map((r) => r.title)).toEqual(["Send CVs"]);
      // The Done task due Dec 7 is NOT overdue (it is done) and NOT due.
      expect(due.total).toBe(1);
      expect(overdue.total).toBe(1);
      expect(completed.total).toBe(1);
    });
  });

  // --- Integration fixes: legacy stage events + shortlisted KPI ---------
  describe("legacy stage events and the shortlisted KPI", () => {
    it("stageEnteredByEvent prefers after.status, then parses legacy text", () => {
      expect(stageEnteredByEvent({ after: { status: "Booked" }, action: "Moved to Contacting" })).toBe("Booked");
      expect(stageEnteredByEvent({ action: "Moved to Booked" })).toBe("Booked");
      expect(stageEnteredByEvent({ action: "Moved to Contacting", details: "Stage: New → Contacting" })).toBe("Contacting");
      expect(stageEnteredByEvent({ details: "Stage: New → Referred" })).toBe("Referred");
      expect(stageEnteredByEvent({ action: "Logged WhatsApp note" })).toBeNull();
      expect(stageEnteredByEvent({})).toBeNull();
      expect(stageEnteredByEvent({ action: "Moved to Nowhere" })).toBeNull();
    });

    it("a legacy stage event without before/after counts in movements + drill-down", async () => {
      // Isolated 15 Nov 2026 period — no other test touches it. The event
      // references the existing r2 requisition (its status is NOT changed,
      // so no company/requisition counts move); only the event itself is
      // synthetic history for the legacy-parse path.
      await Activity.create({
        action: "Moved to Placed", eventType: "requisition.stage_changed", entityType: "requisition",
        entityId: r2Id, entityLabel: "Beta Co · UI Designer",
        occurredAt: T("2026-11-15T04:00:00.000Z"),
        relatedIds: { requisitionId: r2Id },
      });
      const { parsed, matches } = await matchesFor("2026-11-15", "2026-11-15");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.stageMovements).toEqual({ Placed: 1 });
      expect(kpis.stageMovementsTotal).toBe(1);
      const d = await getDrilldown("stageMovements:Placed", parsed.period, matches, 1, 50);
      expect(d.total).toBe(1);
      expect(d.records[0].stageEntered).toBe("Placed");
      expect(d.records[0].action).toBe("Moved to Placed");
    });

    it("shortlisted counts submissions created in the period that reached Shortlisted", async () => {
      const c3 = await Candidate.create({ name: "Omar", status: "Shortlisted" });
      await CandidateSubmission.create({
        candidateId: c3._id, requisitionId: r2Id, status: "Shortlisted",
        createdAt: T("2026-11-15T05:00:00.000Z"),
        updatedAt: T("2026-11-15T05:00:00.000Z"),
      });
      // A Matched-only submission created the same day must NOT count.
      const c4 = await Candidate.create({ name: "Sara", status: "Shortlisted" });
      await CandidateSubmission.create({
        candidateId: c4._id, requisitionId: r2Id, status: "Matched",
        createdAt: T("2026-11-15T06:00:00.000Z"),
        updatedAt: T("2026-11-15T06:00:00.000Z"),
      });
      const { parsed, matches } = await matchesFor("2026-11-15", "2026-11-15");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.shortlisted).toBe(1);
      const d = await getDrilldown("shortlisted", parsed.period, matches, 1, 50);
      expect(d.total).toBe(1);
      expect(d.records[0].candidateName).toBe("Omar");
    });
  });

  // --- Cohort conversion -----------------------------------------------------
  describe("cohort conversion", () => {
    it("uses only the period's own cohort", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const c = await computeCohortConversion(parsed.period, matches);
      expect(c.cohortSize).toBe(1);
      expect(c.booked).toBe(1);
      expect(c.referred).toBe(0);
      expect(c.placed).toBe(0);
      expect(c.bookedPct).toBe(100);
      expect(c.referredPct).toBe(0);
      expect(c.placedPct).toBe(0);
      expect(c.label).toContain("Cohort conversion");
    });

    it("returns nulls (not 0) when the cohort is empty", async () => {
      const { parsed, matches } = await matchesFor("2026-11-01", "2026-11-02");
      const c = await computeCohortConversion(parsed.period, matches);
      expect(c.cohortSize).toBe(0);
      expect(c.booked).toBeNull();
      expect(c.referred).toBeNull();
      expect(c.placed).toBeNull();
      expect(c.bookedPct).toBeNull();
      expect(c.referredPct).toBeNull();
      expect(c.placedPct).toBeNull();
    });

    it("counts a cohort member booked in a LATER period (event any time after collection)", async () => {
      // R3 was collected 1 Dec (last-week cohort) and moved to Referred 3 Dec.
      const { parsed, matches } = await matchesFor("2026-11-29", "2026-12-05");
      const c = await computeCohortConversion(parsed.period, matches);
      expect(c.cohortSize).toBe(1);
      expect(c.referred).toBe(1);
      expect(c.referredPct).toBe(100);
      expect(c.booked).toBe(0);
    });
  });

  // --- Filters -----------------------------------------------------------------
  describe("filters narrow results", () => {
    it("company filter narrows every metric", async () => {
      const { parsed, matches } = await matchesFor("2026-12-01", "2026-12-31", `&company=${String(acmeId)}`);
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.requisitionsCollected).toBe(2); // R1 + R3
      expect(kpis.outreachAttempts).toBe(3); // T1, T2, T5
      expect(kpis.referralsSent).toBe(3); // S1 + S2 (both R1) + S3 (R3)
      expect(kpis.uniquePeopleContacted).toBe(1); // Alice only
    });

    it("source filter narrows through the requisition", async () => {
      const { parsed, matches } = await matchesFor("2026-12-01", "2026-12-31", "&source=Facebook");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.requisitionsCollected).toBe(1);
      expect(kpis.outreachAttempts).toBe(2); // T1 + T2 via R1
      expect(kpis.meaningfulConversations).toBe(2);
    });

    it("channel filter narrows touchpoints", async () => {
      const { parsed, matches } = await matchesFor("2026-12-01", "2026-12-31", "&channel=WhatsApp");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.outreachAttempts).toBe(2); // T1 + T4
      expect(kpis.meaningfulConversations).toBe(1); // T1 only
    });

    it("stage filter narrows requisitions and stage movements", async () => {
      const { parsed, matches } = await matchesFor("2026-12-01", "2026-12-31", "&stage=Booked");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.requisitionsCollected).toBe(1);
      expect(kpis.stageMovements).toEqual({ Booked: 1 });
    });

    it("outcome filter matches case-insensitively after trimming", async () => {
      const { parsed, matches } = await matchesFor(
        "2026-12-01", "2026-12-31", "&outcome=%20interested%20",
      );
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.outreachAttempts).toBe(1);
      expect(kpis.meaningfulConversations).toBe(1);
    });

    it("person filter narrows to that person's touchpoints", async () => {
      const { parsed, matches } = await matchesFor("2026-12-01", "2026-12-31", `&person=${String(aliceId)}`);
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.outreachAttempts).toBe(3); // T1, T2, T5
      expect(kpis.uniquePeopleContacted).toBe(1);
    });

    it("priority and submissionStatus filters narrow their collections", async () => {
      const { parsed: p1, matches: m1 } = await matchesFor("2026-12-08", "2026-12-08", "&priority=High");
      expect((await computeKpis(p1.period, m1)).requisitionsCollected).toBe(1);
      const { parsed: p2, matches: m2 } = await matchesFor("2026-12-06", "2026-12-12", "&submissionStatus=Interview");
      expect((await computeKpis(p2.period, m2)).referralsSent).toBe(1);
    });
  });

  // --- Drill-down ----------------------------------------------------------------
  describe("drill-down returns exactly the KPI's records", () => {
    it("outreachAttempts drill-down ids match a direct count", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const d = await getDrilldown("outreachAttempts", parsed.period, matches, 1, 50);
      expect(d.total).toBe(2);
      expect(d.records.map((r) => String(r._id)).sort()).toEqual(
        [String(t1Id), String(t2Id)].sort(),
      );
      expect(d.records[0].personName).toBe("Alice");
      expect(d.records[0].company).toBe("Acme Ltd");
    });

    it("meaningfulConversations drill-down includes the inbound meaningful touchpoint", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const d = await getDrilldown("meaningfulConversations", parsed.period, matches, 1, 50);
      expect(d.total).toBe(3);
      expect(d.records.map((r) => String(r._id)).sort()).toEqual(
        [String(t1Id), String(t2Id), String(t3Id)].sort(),
      );
    });

    it("stageMovements:<Stage> returns the event, and an unknown key is a 400", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const d = await getDrilldown("stageMovements:Booked", parsed.period, matches, 1, 50);
      expect(d.total).toBe(1);
      expect(String(d.records[0]._id)).toBe(String(a1Id));
      expect(d.records[0].stageEntered).toBe("Booked");
      const empty = await getDrilldown("stageMovements:Referred", parsed.period, matches, 1, 50);
      expect(empty.total).toBe(0);
      await expect(getDrilldown("nope", parsed.period, matches, 1, 50)).rejects.toThrow();
      await expect(getDrilldown("stageMovements:Bogus", parsed.period, matches, 1, 50)).rejects.toThrow();
    });

    it("uniquePeople/uniqueCompanies drill-downs list exactly the counted records", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const people = await getDrilldown("uniquePeopleContacted", parsed.period, matches, 1, 50);
      expect(people.total).toBe(2);
      expect(people.records.map((r) => r.personName).sort()).toEqual(["Alice", "Bob"]);
      const companies = await getDrilldown("uniqueCompaniesContacted", parsed.period, matches, 1, 50);
      expect(companies.total).toBe(2);
      expect(companies.records.map((r) => r.company).sort()).toEqual(["Acme Ltd", "Beta Co"]);
    });

    it("interviews drill-down returns one record per interview event", async () => {
      const { parsed, matches } = await matchesFor("2026-12-08", "2026-12-08");
      const d = await getDrilldown("interviews", parsed.period, matches, 1, 50);
      expect(d.total).toBe(2);
      expect(d.records.map((r) => r.interviewRound).sort()).toEqual(["Screening", "Technical"]);
    });
  });

  // --- Trend ---------------------------------------------------------------------
  describe("trend buckets", () => {
    it("one bucket for a single day, seven for a week, one per day for a month", async () => {
      const { parsed: day, matches: mDay } = await matchesFor("2026-12-08", "2026-12-08");
      const dayTrend = await buildTrend(day.period, mDay);
      expect(dayTrend).toHaveLength(1);
      expect(dayTrend[0]).toEqual({
        date: "2026-12-08",
        label: "Tue 8 Dec",
        outreachAttempts: 2,
        meaningfulConversations: 3,
        requisitionsCollected: 1,
        referralsSent: 1,
      });
      const { parsed: week, matches: mWeek } = await matchesFor("2026-12-06", "2026-12-12");
      const weekTrend = await buildTrend(week.period, mWeek);
      expect(weekTrend).toHaveLength(7);
      expect(weekTrend[0].date).toBe("2026-12-06");
      expect(weekTrend[0].label).toBe("Sun 6 Dec");
      expect(weekTrend[1]).toMatchObject({ date: "2026-12-07", outreachAttempts: 1, requisitionsCollected: 1, referralsSent: 1 });
      expect(weekTrend[6].date).toBe("2026-12-12");
      const { parsed: month, matches: mMonth } = await matchesFor("2026-12-01", "2026-12-31");
      expect((await buildTrend(month.period, mMonth))).toHaveLength(31);
    });
  });

  // --- Route: auth, validation, shape -------------------------------------------
  describe("GET /api/reports route", () => {
    it("unauthenticated → 401", async () => {
      const res = await reportsRoute.GET!(new NextRequest("http://localhost/api/reports"));
      expect(res.status).toBe(401);
    });

    it("returns the new shape (no old aggregate fields) for a signed-in member", async () => {
      const { res, body } = await getReport(
        "http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-08",
      );
      expect(res.status).toBe(200);
      expect(body.configured).toBe(true);
      const report = body.report;
      expect(report.template).toBe("daily");
      expect(report.period.key).toBe("custom");
      expect(report.period.label).toBe("Custom, 8 Dec 2026");
      expect(report.period.timezone).toBe("Asia/Dhaka");
      expect(report.kpis.outreachAttempts).toBe(2);
      expect(report.kpis.meaningfulConversations).toBe(3);
      expect(report.cohortConversion.cohortSize).toBe(1);
      expect(report.cohortConversion.bookedPct).toBe(100);
      expect(report.trend).toHaveLength(1);
      // Default records: the period's touchpoints, most recent first.
      expect(report.totalRecords).toBe(3);
      expect(report.records[0]._id).toBe(String(t3Id));
      expect(report.page).toBe(1);
      expect(report.limit).toBe(50);
      // Old all-time aggregate shape is gone from the response.
      for (const old of ["bySource", "byStage", "conversion", "monthly", "placementsByCompany", "totalRequisitions"]) {
        expect(report[old]).toBeUndefined();
      }
    });

    it("drilldown param swaps in the KPI's records", async () => {
      const { res, body } = await getReport(
        "http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-08&drilldown=outreachAttempts",
      );
      expect(res.status).toBe(200);
      expect(body.report.totalRecords).toBe(2);
      expect(body.report.records.map((r: { _id: string }) => r._id).sort()).toEqual(
        [String(t1Id), String(t2Id)].sort(),
      );
    });

    it("invalid params → 400 with a clear message", async () => {
      for (const url of [
        "http://localhost/api/reports?source=Nope",
        "http://localhost/api/reports?period=custom",
        "http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-07",
        "http://localhost/api/reports?period=today&from=2026-12-08",
        "http://localhost/api/reports?company=not-an-object-id",
      ]) {
        const { res, body } = await getReport(url);
        expect(res.status, url).toBe(400);
        expect(typeof body.error).toBe("string");
        expect(body.error.length).toBeGreaterThan(0);
      }
      // Unknown drill-down key is also a 400 (not a 500).
      const { res } = await getReport(
        "http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-08&drilldown=bogus",
      );
      expect(res.status).toBe(400);
    });

    it("non-Admin export → 403; Admin CSV export applies the same filters", async () => {
      const xlsxMember = await reportsRoute.GET!(
        new NextRequest("http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-08&format=xlsx", {
          headers: authHeaders(memberToken),
        }),
      );
      expect(xlsxMember.status).toBe(403);
      const csvAdmin = await reportsRoute.GET!(
        new NextRequest("http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-08&format=csv", {
          headers: authHeaders(adminToken),
        }),
      );
      expect(csvAdmin.status).toBe(200);
      expect(csvAdmin.headers.get("content-type")).toContain("text/csv");
      const text = await csvAdmin.text();
      const lines = text.trim().split("\n");
      expect(lines[0]).toContain("Company,Role,Source,Stage");
      expect(lines).toHaveLength(2); // header + R1 only (today's requisition)
      expect(lines[1]).toContain("Backend Developer");
    });

    it("template presets resolve (daily → today) and echo filters", async () => {
      const { res, body } = await getReport(
        "http://localhost/api/reports?template=weekly&company=" + String(acmeId),
      );
      expect(res.status).toBe(200);
      expect(body.report.template).toBe("weekly");
      expect(body.report.filters).toEqual({ company: String(acmeId) });
      // template=weekly resolves to this-week when no period is given.
      expect(body.report.period.key).toBe("this-week");
    });
  });

  // --- Companies route extension ---------------------------------------------------
  describe("GET /api/companies extension", () => {
    it("adds lastTouchAt, referrals, openRequisitions and partnered", async () => {
      const res = await companiesRoute.GET!(
        new NextRequest("http://localhost/api/companies", { headers: authHeaders(memberToken) }),
      );
      expect(res.status).toBe(200);
      const items = (await res.json()).items as Record<string, unknown>[];
      const acme = items.find((i) => i.name === "Acme Ltd")!;
      const beta = items.find((i) => i.name === "Beta Co")!;
      // Latest Acme touchpoint is T2 (03:30Z Dec 8).
      expect(new Date(String(acme.lastTouchAt)).toISOString()).toBe("2026-12-08T03:30:00.000Z");
      expect(acme.referrals).toBe(3); // S1 + S2 (R1) + S3 (R3)
      expect(acme.openRequisitions).toBe(1); // R1 Booked; R3 Referred is not open
      expect(acme.partnered).toBe(true); // Active Partner + Booked requisition
      expect(beta.referrals).toBe(0);
      expect(beta.openRequisitions).toBe(1); // R2 New
      expect(beta.partnered).toBe(false);
      // Existing shape is untouched.
      expect(acme.requisitions).toBe(2);
      expect(acme.people).toBe(1);
      expect((acme.contacts as unknown[])).toHaveLength(1);
    });

    it("?partnered=true returns only partner companies", async () => {
      const res = await companiesRoute.GET!(
        new NextRequest("http://localhost/api/companies?partnered=true", { headers: authHeaders(memberToken) }),
      );
      expect(res.status).toBe(200);
      const items = (await res.json()).items as { name: string }[];
      expect(items.map((i) => i.name)).toEqual(["Acme Ltd"]);
      const resFalse = await companiesRoute.GET!(
        new NextRequest("http://localhost/api/companies?partnered=false", { headers: authHeaders(memberToken) }),
      );
      const itemsFalse = (await resFalse.json()).items as { name: string }[];
      expect(itemsFalse.map((i) => i.name)).toEqual(["Beta Co"]);
    });
  });

  // --- Stage filter + legacy events (the after.status bug) -------------------
  // Placed LAST on purpose: these tests create two extra requisitions
  // (r4 Contacting, r5 Closed), which would break the all-time company
  // counts asserted in the companies block above. Everything here uses the
  // isolated 20 Nov 2026 period, which no other test touches.
  describe("stage filter matches legacy events without after.status", () => {
    let r4Id: mongoose.Types.ObjectId;
    let r5Id: mongoose.Types.ObjectId;

    beforeAll(async () => {
      const r4 = await Requisition.create({
        company: "Beta Co", companyId: betaId, role: "QA Engineer", source: "WhatsApp",
        status: "Contacting", priority: "Medium", primaryPersonId: bobId,
        collectedAt: T("2026-11-20T02:00:00.000Z"), receivedDate: T("2026-11-20T02:00:00.000Z"),
      });
      const r5 = await Requisition.create({
        company: "Acme Ltd", companyId: acmeId, role: "DevOps Engineer", source: "LinkedIn",
        status: "Closed", priority: "Low", primaryPersonId: aliceId,
        collectedAt: T("2026-11-20T03:00:00.000Z"), receivedDate: T("2026-11-20T03:00:00.000Z"),
      });
      r4Id = r4._id as mongoose.Types.ObjectId;
      r5Id = r5._id as mongoose.Types.ObjectId;

      // Legacy stage events exactly like the live ones: NO before/after
      // snapshot — the entered stage lives only in the action text.
      const legacy = async (reqId: mongoose.Types.ObjectId, label: string, stage: string, at: string) => {
        await Activity.create({
          action: `Moved to ${stage}`, eventType: "requisition.stage_changed", entityType: "requisition",
          entityId: reqId, entityLabel: label,
          occurredAt: T(at),
          relatedIds: { requisitionId: reqId },
        });
      };
      await legacy(r1Id, "Acme Ltd · Backend Developer", "Booked", "2026-11-20T04:00:00.000Z");
      await legacy(r1Id, "Acme Ltd · Backend Developer", "Booked", "2026-11-20T05:00:00.000Z");
      await legacy(r4Id, "Beta Co · QA Engineer", "Contacting", "2026-11-20T06:00:00.000Z");
      await legacy(r4Id, "Beta Co · QA Engineer", "Contacting", "2026-11-20T07:00:00.000Z");
      await legacy(r5Id, "Acme Ltd · DevOps Engineer", "Closed", "2026-11-20T08:00:00.000Z");
      // R2 is currently New, but its event enters Contacting: it counts
      // unfiltered, but must NOT appear under the New or Contacting filters
      // (the filter scopes to requisitions in that stage AND movements
      // into that stage).
      await legacy(r2Id, "Beta Co · UI Designer", "Contacting", "2026-11-20T09:00:00.000Z");
    });

    it("unfiltered counts every legacy movement", async () => {
      const { parsed, matches } = await matchesFor("2026-11-20", "2026-11-20");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.stageMovements).toEqual({ Booked: 2, Contacting: 3, Closed: 1 });
      expect(kpis.stageMovementsTotal).toBe(6);
      expect(kpis.requisitionsCollected).toBe(2); // R4 + R5
    });

    it("stage=Booked returns only Booked movements", async () => {
      const { parsed, matches } = await matchesFor("2026-11-20", "2026-11-20", "&stage=Booked");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.stageMovements).toEqual({ Booked: 2 });
      expect(kpis.stageMovementsTotal).toBe(2);
      expect(kpis.requisitionsCollected).toBe(0); // R1 was collected 8 Dec
    });

    it("stage=Contacting returns only Contacting movements of Contacting requisitions", async () => {
      const { parsed, matches } = await matchesFor("2026-11-20", "2026-11-20", "&stage=Contacting");
      const kpis = await computeKpis(parsed.period, matches);
      // R2's Contacting event is excluded: R2 is currently New.
      expect(kpis.stageMovements).toEqual({ Contacting: 2 });
      expect(kpis.stageMovementsTotal).toBe(2);
      expect(kpis.requisitionsCollected).toBe(1); // R4
    });

    it("stage=Closed returns only Closed movements", async () => {
      const { parsed, matches } = await matchesFor("2026-11-20", "2026-11-20", "&stage=Closed");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.stageMovements).toEqual({ Closed: 1 });
      expect(kpis.stageMovementsTotal).toBe(1);
      expect(kpis.requisitionsCollected).toBe(1); // R5
    });

    it("stage=New returns no movements (no event enters New)", async () => {
      const { parsed, matches } = await matchesFor("2026-11-20", "2026-11-20", "&stage=New");
      const kpis = await computeKpis(parsed.period, matches);
      expect(kpis.stageMovements).toEqual({});
      expect(kpis.stageMovementsTotal).toBe(0);
      expect(kpis.requisitionsCollected).toBe(0); // R2 was collected 7 Dec
    });

    it("stageMovements drill-down returns the filtered records", async () => {
      const { parsed, matches } = await matchesFor("2026-11-20", "2026-11-20", "&stage=Booked");
      const d = await getDrilldown("stageMovements:Booked", parsed.period, matches, 1, 50);
      expect(d.total).toBe(2);
      expect(d.records.every((r) => r.stageEntered === "Booked")).toBe(true);
      const { parsed: p2, matches: m2 } = await matchesFor("2026-11-20", "2026-11-20", "&stage=Contacting");
      const d2 = await getDrilldown("stageMovements:Contacting", p2.period, m2, 1, 50);
      expect(d2.total).toBe(2);
      expect(d2.records.every((r) => r.stageEntered === "Contacting")).toBe(true);
    });
  });
});
