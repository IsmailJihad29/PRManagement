/**
 * Referral chain — sending a referral in the UI must land in Reports:
 * the linked CandidateSubmission becomes "CV Sent" with a referredAt
 * (today, Asia/Dhaka, start of day), so the referralsSent KPI counts
 * it in the right period; moving the status away clears the referral.
 *
 * The UI only ever PUTs /api/candidates/[id] (candidate form dropdown
 * + requisition-detail "Send referral" action) and that route only ever
 * touched the candidate — the submission stayed "Shortlisted" and
 * referredAt had no writer at all. syncSubmissionReferral
 * (lib/submissions.ts) is the fix; these tests drive it through the
 * real route.
 *
 * Auth is PAUSED for this file (the production default): getAuth
 * returns the synthetic Admin, so no session setup is needed.
 *
 * Tests run in order within this file: the KPI assertions assume the
 * referral/hire counts stated in the comments at that point.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { startTestDb, stopTestDb } from "./helpers";
import { Candidate, CandidateSubmission, Company, Requisition } from "@/lib/models";
import { addDhakaDays, dhakaDateOf, dhakaDateString, startOfDhakaDay } from "@/lib/reports/periods";
import { applyFilters, parseReportParams } from "@/lib/reports/filters";
import { computeKpis } from "@/lib/reports/metrics";
import { getDrilldown } from "@/lib/reports/drilldown";

const T = (s: string) => new Date(s);

type CandidatesRoute = {
  PUT?: (req: NextRequest, ctx: { params: { id: string } }) => Promise<Response>;
};

describe("referral chain", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];
  let candidatesRoute: CandidatesRoute;

  let r1Id: mongoose.Types.ObjectId;
  let c1Id: mongoose.Types.ObjectId;
  let c2Id: mongoose.Types.ObjectId;
  let c3Id: mongoose.Types.ObjectId;
  let s1Id: mongoose.Types.ObjectId;
  let s2Id: mongoose.Types.ObjectId;
  let s3Id: mongoose.Types.ObjectId;

  async function putCandidate(id: mongoose.Types.ObjectId, body: Record<string, unknown>) {
    const res = await candidatesRoute.PUT!(
      new NextRequest(`http://localhost/api/candidates/${String(id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: { id: String(id) } },
    );
    return res;
  }

  /** KPIs + referrals drill-down for one Dhaka day (custom period). */
  async function referralsOn(day: string) {
    const parsed = parseReportParams(new URLSearchParams(`period=custom&from=${day}&to=${day}`), new Date());
    const matches = await applyFilters(parsed);
    const kpis = await computeKpis(parsed.period, matches);
    const drill = await getDrilldown("referralsSent", parsed.period, matches, 1, 50);
    return { kpis, drill };
  }

  /** Hires KPI for one Dhaka day (custom period). */
  async function hiresOn(day: string) {
    const parsed = parseReportParams(new URLSearchParams(`period=custom&from=${day}&to=${day}`), new Date());
    const matches = await applyFilters(parsed);
    const kpis = await computeKpis(parsed.period, matches);
    return kpis;
  }

  function todayDhaka(): string {
    return dhakaDateString(new Date());
  }

  function yesterdayDhaka(): string {
    const d = addDhakaDays(dhakaDateOf(new Date()), -1);
    return `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  }

  beforeAll(async () => {
    delete process.env.AUTH_ENABLED;
    ({ mongod } = await startTestDb());
    candidatesRoute = (await import("@/app/api/candidates/[id]/route")) as CandidatesRoute;

    const acme = await Company.create({ name: "Acme Ltd", normalizedName: "acme ltd", relationshipStatus: "Active Partner" });
    const r1 = await Requisition.create({
      company: "Acme Ltd",
      companyId: acme._id as mongoose.Types.ObjectId,
      role: "Backend Developer",
      source: "Facebook",
      status: "Shortlisting",
      priority: "High",
      collectedAt: T("2026-12-08T02:00:00.000Z"),
      receivedDate: T("2026-12-08T02:00:00.000Z"),
    });
    r1Id = r1._id as mongoose.Types.ObjectId;

    const c1 = await Candidate.create({ name: "Hira", role: "Backend Developer", status: "Shortlisted", requisitionId: r1Id });
    const c2 = await Candidate.create({ name: "Mina", role: "Backend Developer", status: "Shortlisted", requisitionId: r1Id });
    const c3 = await Candidate.create({ name: "Rafi", role: "Backend Developer", status: "Shortlisted", requisitionId: r1Id });
    c1Id = c1._id as mongoose.Types.ObjectId;
    c2Id = c2._id as mongoose.Types.ObjectId;
    c3Id = c3._id as mongoose.Types.ObjectId;

    const s1 = await CandidateSubmission.create({
      candidateId: c1Id, requisitionId: r1Id, status: "Shortlisted",
    });
    // c2's submission was already referred on Dec 5 (an earlier referral).
    const s2 = await CandidateSubmission.create({
      candidateId: c2Id, requisitionId: r1Id, status: "CV Sent",
      referredAt: T("2026-12-05T03:00:00.000Z"),
    });
    const s3 = await CandidateSubmission.create({
      candidateId: c3Id, requisitionId: r1Id, status: "Shortlisted",
    });
    s1Id = s1._id as mongoose.Types.ObjectId;
    s2Id = s2._id as mongoose.Types.ObjectId;
    s3Id = s3._id as mongoose.Types.ObjectId;
  });

  afterAll(async () => {
    await stopTestDb(mongod);
  });

  it("PUT Sent as Referral (with requisitionId) makes the submission CV Sent with today's Dhaka referredAt", async () => {
    const expectedReferredAt = startOfDhakaDay(dhakaDateOf(new Date()));
    const res = await putCandidate(c1Id, { status: "Sent as Referral", requisitionId: String(r1Id) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.item.status).toBe("Sent as Referral");

    const sub = await CandidateSubmission.findById(s1Id).lean();
    expect(sub?.status).toBe("CV Sent");
    expect(sub?.referredAt?.toISOString()).toBe(expectedReferredAt.toISOString());
  });

  it("Reports referralsSent KPI counts the referral today (and only today), with drill-down", async () => {
    // Exactly one referral exists today at this point (c1, referred above).
    const today = await referralsOn(todayDhaka());
    expect(today.kpis.referralsSent).toBe(1);
    expect(today.drill.total).toBe(1);
    expect(today.drill.records.map((r) => r.candidateName)).toEqual(["Hira"]);

    const yesterday = await referralsOn(yesterdayDhaka());
    expect(yesterday.kpis.referralsSent).toBe(0);
    expect(yesterday.drill.total).toBe(0);
  });

  it("PUT away from Sent as Referral clears referredAt and the KPI drops back to 0", async () => {
    // No requisitionId in the body: scoping must fall back to the
    // candidate's stored requisitionId.
    const res = await putCandidate(c1Id, { status: "Shortlisted" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.item.status).toBe("Shortlisted");

    const sub = await CandidateSubmission.findById(s1Id).lean();
    expect(sub?.status).toBe("Shortlisted");
    expect(sub?.referredAt).toBeNull();

    const today = await referralsOn(todayDhaka());
    expect(today.kpis.referralsSent).toBe(0);
  });

  it("an existing referredAt is kept when the candidate is referred again", async () => {
    const res = await putCandidate(c2Id, { status: "Sent as Referral", requisitionId: String(r1Id) });
    expect(res.status).toBe(200);
    const sub = await CandidateSubmission.findById(s2Id).lean();
    expect(sub?.status).toBe("CV Sent");
    // The Dec 5 date from the fixture — not overwritten with today.
    expect(sub?.referredAt?.toISOString()).toBe("2026-12-05T03:00:00.000Z");

    // ...and it counts in its own period (Dec 5), not today.
    const dec5 = await referralsOn("2026-12-05");
    expect(dec5.kpis.referralsSent).toBe(1);
    expect(dec5.drill.records.map((r) => r.candidateName)).toEqual(["Mina"]);
    const today = await referralsOn(todayDhaka());
    expect(today.kpis.referralsSent).toBe(0);
  });

  it("PUT without a status change leaves the submission alone", async () => {
    const res = await putCandidate(c3Id, { phone: "+8801000000003" });
    expect(res.status).toBe(200);
    const sub = await CandidateSubmission.findById(s3Id).lean();
    expect(sub?.status).toBe("Shortlisted");
    expect(sub?.referredAt).toBeUndefined();
    const cand = await Candidate.findById(c3Id).lean();
    expect(cand?.phone).toBe("+8801000000003");
    expect(cand?.status).toBe("Shortlisted");
  });

  it("a referral turning into a hire keeps referredAt and sets hireDate (hire sync intact)", async () => {
    const res = await putCandidate(c1Id, { status: "Sent as Referral", requisitionId: String(r1Id) });
    expect(res.status).toBe(200);
    let sub = await CandidateSubmission.findById(s1Id).lean();
    expect(sub?.status).toBe("CV Sent");
    expect(sub?.referredAt?.toISOString()).toBe(startOfDhakaDay(dhakaDateOf(new Date())).toISOString());

    const placed = await putCandidate(c1Id, { status: "Placed", requisitionId: String(r1Id) });
    expect(placed.status).toBe(200);
    sub = await CandidateSubmission.findById(s1Id).lean();
    expect(sub?.status).toBe("Hired");
    // The referral happened — the hire is its outcome, so the referral date stays.
    expect(sub?.referredAt?.toISOString()).toBe(startOfDhakaDay(dhakaDateOf(new Date())).toISOString());
    expect(sub?.hireDate?.toISOString()).toBe(startOfDhakaDay(dhakaDateOf(new Date())).toISOString());

    // Both count today: the referral was sent and the hire was confirmed.
    const today = await referralsOn(todayDhaka());
    expect(today.kpis.referralsSent).toBe(1);
    expect((await hiresOn(todayDhaka())).hires).toBe(1);

    // Restore: un-place so the fixture ends clean.
    const back = await putCandidate(c1Id, { status: "Shortlisted" });
    expect(back.status).toBe(200);
    const restored = await CandidateSubmission.findById(s1Id).lean();
    expect(restored?.status).toBe("Shortlisted");
    expect(restored?.hireDate).toBeNull();
    expect(restored?.referredAt).toBeNull();
    expect((await hiresOn(todayDhaka())).hires).toBe(0);
  });

  it("PUT Placed without requisitionId still sets hireDate and does not count as a referral", async () => {
    const res = await putCandidate(c3Id, { status: "Placed" });
    expect(res.status).toBe(200);
    const sub = await CandidateSubmission.findById(s3Id).lean();
    expect(sub?.status).toBe("Hired");
    expect(sub?.hireDate?.toISOString()).toBe(startOfDhakaDay(dhakaDateOf(new Date())).toISOString());
    expect(sub?.referredAt).toBeUndefined();

    expect((await hiresOn(todayDhaka())).hires).toBe(1);
    expect((await referralsOn(todayDhaka())).kpis.referralsSent).toBe(0);

    // Restore: un-place so the fixture ends clean.
    const back = await putCandidate(c3Id, { status: "Shortlisted" });
    expect(back.status).toBe(200);
    const restored = await CandidateSubmission.findById(s3Id).lean();
    expect(restored?.status).toBe("Shortlisted");
    expect(restored?.hireDate).toBeNull();
  });
});
