/**
 * Hire chain — marking a candidate "Placed" in the UI must land in
 * Reports: the linked CandidateSubmission becomes "Hired" with a
 * hireDate (today, Asia/Dhaka, start of day), so the hires KPI counts
 * it in the right period; moving the status away clears the hire.
 *
 * The UI only ever PUTs /api/candidates/[id] (candidate form dropdown
 * + requisition-detail actions) and that route never touched the
 * submission — hireDate had no writer at all. syncSubmissionHire
 * (lib/submissions.ts) is the fix; these tests drive it through the
 * real route.
 *
 * Auth is PAUSED for this file (the production default): getAuth
 * returns the synthetic Admin, so no session setup is needed.
 *
 * Tests run in order within this file: the KPI assertions assume
 * exactly one hire exists at that point (see the comments).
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

describe("hire chain", () => {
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

  /** KPIs + hires drill-down for one Dhaka day (custom period). */
  async function hiresOn(day: string) {
    const parsed = parseReportParams(new URLSearchParams(`period=custom&from=${day}&to=${day}`), new Date());
    const matches = await applyFilters(parsed);
    const kpis = await computeKpis(parsed.period, matches);
    const drill = await getDrilldown("hires", parsed.period, matches, 1, 50);
    return { kpis, drill };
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
      status: "Referred",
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
      candidateId: c1Id, requisitionId: r1Id, status: "CV Sent",
      referredAt: T("2026-12-08T03:00:00.000Z"),
    });
    // c2's submission already has a hire date (an earlier Placed).
    const s2 = await CandidateSubmission.create({
      candidateId: c2Id, requisitionId: r1Id, status: "CV Sent",
      referredAt: T("2026-12-05T03:00:00.000Z"),
      hireDate: T("2026-12-05T00:00:00.000Z"),
    });
    const s3 = await CandidateSubmission.create({
      candidateId: c3Id, requisitionId: r1Id, status: "CV Sent",
      referredAt: T("2026-12-08T03:00:00.000Z"),
    });
    s1Id = s1._id as mongoose.Types.ObjectId;
    s2Id = s2._id as mongoose.Types.ObjectId;
    s3Id = s3._id as mongoose.Types.ObjectId;
  });

  afterAll(async () => {
    await stopTestDb(mongod);
  });

  it("PUT Placed (with requisitionId) makes the submission Hired with today's Dhaka hireDate", async () => {
    const expectedHireDate = startOfDhakaDay(dhakaDateOf(new Date()));
    const res = await putCandidate(c1Id, { status: "Placed", requisitionId: String(r1Id) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.item.status).toBe("Placed");

    const sub = await CandidateSubmission.findById(s1Id).lean();
    expect(sub?.status).toBe("Hired");
    expect(sub?.hireDate?.toISOString()).toBe(expectedHireDate.toISOString());
  });

  it("Reports hires KPI counts the hire today (and only today), with drill-down", async () => {
    // Exactly one hire exists at this point (c1, placed in the test above).
    const today = await hiresOn(todayDhaka());
    expect(today.kpis.hires).toBe(1);
    expect(today.drill.total).toBe(1);
    expect(today.drill.records.map((r) => r.candidateName)).toEqual(["Hira"]);

    const yesterday = await hiresOn(yesterdayDhaka());
    expect(yesterday.kpis.hires).toBe(0);
    expect(yesterday.drill.total).toBe(0);
  });

  it("PUT away from Placed clears hireDate and the KPI drops back to 0", async () => {
    // No requisitionId in the body: scoping must fall back to the
    // candidate's stored requisitionId.
    const res = await putCandidate(c1Id, { status: "Sent as Referral" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.item.status).toBe("Sent as Referral");

    const sub = await CandidateSubmission.findById(s1Id).lean();
    expect(sub?.status).toBe("CV Sent");
    expect(sub?.hireDate).toBeNull();

    const today = await hiresOn(todayDhaka());
    expect(today.kpis.hires).toBe(0);
  });

  it("an existing hireDate is kept when the candidate is Placed again", async () => {
    const res = await putCandidate(c2Id, { status: "Placed", requisitionId: String(r1Id) });
    expect(res.status).toBe(200);
    const sub = await CandidateSubmission.findById(s2Id).lean();
    expect(sub?.status).toBe("Hired");
    // The Dec 5 date from the fixture — not overwritten with today.
    expect(sub?.hireDate?.toISOString()).toBe("2026-12-05T00:00:00.000Z");

    // ...and it counts in its own period (Dec 5), not today.
    const dec5 = await hiresOn("2026-12-05");
    expect(dec5.kpis.hires).toBe(1);
    expect(dec5.drill.records.map((r) => r.candidateName)).toEqual(["Mina"]);
    const today = await hiresOn(todayDhaka());
    expect(today.kpis.hires).toBe(0);
  });

  it("PUT without a status change leaves the submission alone", async () => {
    const res = await putCandidate(c3Id, { phone: "+8801000000003" });
    expect(res.status).toBe(200);
    const sub = await CandidateSubmission.findById(s3Id).lean();
    expect(sub?.status).toBe("CV Sent");
    expect(sub?.hireDate).toBeUndefined();
    const cand = await Candidate.findById(c3Id).lean();
    expect(cand?.phone).toBe("+8801000000003");
    expect(cand?.status).toBe("Shortlisted");
  });

  it("PUT Placed without requisitionId syncs via the stored requisitionId", async () => {
    const res = await putCandidate(c3Id, { status: "Placed" });
    expect(res.status).toBe(200);
    const sub = await CandidateSubmission.findById(s3Id).lean();
    expect(sub?.status).toBe("Hired");
    expect(sub?.hireDate?.toISOString()).toBe(startOfDhakaDay(dhakaDateOf(new Date())).toISOString());

    // Restore: un-place so the fixture ends clean.
    const back = await putCandidate(c3Id, { status: "Shortlisted" });
    expect(back.status).toBe(200);
    const restored = await CandidateSubmission.findById(s3Id).lean();
    expect(restored?.status).toBe("Shortlisted");
    expect(restored?.hireDate).toBeNull();
  });
});
