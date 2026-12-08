/**
 * Excel export tests — workbook accuracy against the same filtered query
 * the JSON report uses, real Excel date cells, formula-injection
 * escaping, Summary metadata, and the ?format=xlsx route (headers,
 * Admin-only, filename).
 *
 * Separate in-memory DB + fixture from tests/reports.test.ts (vitest
 * runs each file in its own worker with its own server).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { startTestDb, stopTestDb } from "./helpers";
import {
  Candidate,
  CandidateSubmission,
  Company,
  Person,
  Requisition,
  Task,
  Touchpoint,
} from "@/lib/models";
import { parseReportParams, applyFilters } from "@/lib/reports/filters";
import { buildTrend, computeCohortConversion, computeKpis } from "@/lib/reports/metrics";
import { collectExportData } from "@/lib/reports/exportData";
import { buildReportWorkbook, escapeFormulaValue } from "@/lib/export/excel";

const NOW = new Date("2026-12-08T04:00:00.000Z");
const T = (s: string) => new Date(s);

type RouteModule = { GET?: (req: NextRequest) => Promise<Response> };

describe("excel export", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];
  let reportsRoute: RouteModule;
  let adminToken = "";
  let memberToken = "";
  let sessionCookieName = "pr_session";

  beforeAll(async () => {
    // This file asserts role-based behaviour (Member export → 403,
    // unauthenticated → 401), which only holds when auth is ENABLED.
    // (Auth is paused by default since 2026-12-08; isAuthEnabled reads
    // the env at call time, so setting it here covers the whole file.)
    process.env.AUTH_ENABLED = "true";
    ({ mongod } = await startTestDb());

    const gamma = await Company.create({ name: "Gamma Inc", normalizedName: "gamma inc", relationshipStatus: "New" });
    const carol = await Person.create({ name: "Carol", company: "Gamma Inc", companyId: gamma._id, connectionStatus: "Connecting" });
    const r1 = await Requisition.create({
      company: "Gamma Inc", companyId: gamma._id, role: "QA Engineer", source: "Facebook",
      status: "Contacting", priority: "High", headcount: 2, primaryPersonId: carol._id,
      collectedAt: T("2026-12-08T02:00:00.000Z"), receivedDate: T("2026-12-08T02:00:00.000Z"),
    });
    // Notes starting with "=" must be escaped, never executed as a formula.
    await Touchpoint.create({
      personId: carol._id, companyId: gamma._id, requisitionId: r1._id, type: "WhatsApp",
      direction: "Outbound", occurredAt: T("2026-12-08T03:00:00.000Z"), date: T("2026-12-08T03:00:00.000Z"),
      outcome: "Interested", replyStatus: "Waiting for reply",
      notes: "=EVIL() formula injection attempt",
    });
    await Touchpoint.create({
      personId: carol._id, companyId: gamma._id, requisitionId: r1._id, type: "Phone Call",
      occurredAt: T("2026-12-08T03:30:00.000Z"), date: T("2026-12-08T03:30:00.000Z"),
      outcome: "Connected", replyStatus: "Replied", notes: "Normal note",
    });
    const d1 = await Candidate.create({ name: "Dana", status: "Shortlisted" });
    await CandidateSubmission.create({
      candidateId: d1._id, requisitionId: r1._id, status: "CV Sent",
      referredAt: T("2026-12-08T03:00:00.000Z"),
      matchRationale: "=SUM(1+1) rationale",
      matchScore: 82,
    });
    await Task.create({ title: "Call Carol", dueDate: T("2026-12-08T04:00:00.000Z"), status: "Open", priority: "High" });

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
  });

  afterAll(async () => {
    delete process.env.AUTH_ENABLED;
    await stopTestDb(mongod);
  });

  async function buildWorkbook() {
    const parsed = parseReportParams(
      new URLSearchParams("period=custom&from=2026-12-08&to=2026-12-08"),
      NOW,
    );
    const matches = await applyFilters(parsed);
    const [kpis, cohort, trend] = await Promise.all([
      computeKpis(parsed.period, matches),
      computeCohortConversion(parsed.period, matches),
      buildTrend(parsed.period, matches),
    ]);
    const input = await collectExportData(parsed.period, matches, kpis, cohort, trend, parsed.template, parsed.filterEcho);
    const buffer = await buildReportWorkbook(input);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    return { wb, input, buffer };
  }

  /** Find a Summary row by its label cell; returns the value cell. */
  function summaryValue(ws: ExcelJS.Worksheet, label: string): unknown {
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      if (String(row.getCell(1).value ?? "") === label) return row.getCell(2).value;
    }
    return undefined;
  }

  it("escapes formula-injection values the same way csvEscape does", () => {
    expect(escapeFormulaValue("=2+2")).toBe("'=2+2");
    expect(escapeFormulaValue("+2+2")).toBe("'+2+2");
    expect(escapeFormulaValue("-2+2")).toBe("'-2+2");
    expect(escapeFormulaValue("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeFormulaValue("\t=cmd")).toBe("'\t=cmd");
    expect(escapeFormulaValue("normal text")).toBe("normal text");
    expect(escapeFormulaValue("")).toBe("");
  });

  it("builds a 6-sheet workbook whose rows match the filtered query", async () => {
    const { wb } = await buildWorkbook();
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Summary",
      "Activities",
      "Requisitions",
      "Candidate Referrals",
      "Follow-ups & Tasks",
      "Companies & People",
    ]);

    // Summary metadata: template, period, timezone, KPIs, definitions.
    const summary = wb.getWorksheet("Summary")!;
    expect(summaryValue(summary, "Template")).toBe("daily");
    expect(summaryValue(summary, "Timezone")).toBe("Asia/Dhaka");
    expect(summaryValue(summary, "From (Dhaka)")).toBe("2026-12-08");
    expect(summaryValue(summary, "To (Dhaka)")).toBe("2026-12-08");
    expect(summaryValue(summary, "Outreach attempts")).toBe(2);
    expect(summaryValue(summary, "Meaningful conversations")).toBe(2);
    expect(summaryValue(summary, "Requisitions collected")).toBe(1);
    const summaryText = summary
      .getSheetValues()
      .flat()
      .filter((v) => typeof v === "string")
      .join(" ");
    expect(summaryText).toContain("legacy touchpoints with no direction recorded");
    expect(summaryText).toContain("Cohort conversion");
    expect(summaryText).toContain("Touchpoint.occurredAt");

    // Activities: 2 rows, real Date cells, formula escaping on notes.
    const activities = wb.getWorksheet("Activities")!;
    expect(activities.rowCount).toBe(3); // header + 2
    const occurredAt = activities.getRow(2).getCell(7).value;
    expect(occurredAt).toBeInstanceOf(Date);
    expect((occurredAt as Date).toISOString()).toBe("2026-12-08T03:30:00.000Z");
    const notes = [activities.getRow(2).getCell(8).value, activities.getRow(3).getCell(8).value];
    expect(notes).toContain("'=EVIL() formula injection attempt");
    expect(notes).toContain("Normal note");
    // Stable record IDs present; header frozen; auto-filter on.
    expect(String(activities.getRow(2).getCell(1).value)).toMatch(/^[0-9a-f]{24}$/);
    expect(activities.views[0]?.state).toBe("frozen");
    expect(activities.autoFilter).toBeTruthy();

    // Requisitions: 1 row, real dates + numeric openings.
    const reqs = wb.getWorksheet("Requisitions")!;
    expect(reqs.rowCount).toBe(2);
    expect(reqs.getRow(2).getCell(2).value).toBe("QA Engineer");
    expect(reqs.getRow(2).getCell(6).value).toBeInstanceOf(Date);
    expect(reqs.getRow(2).getCell(11).value).toBe(2);

    // Referrals: rationale escaped, referred date is a real Date.
    const refs = wb.getWorksheet("Candidate Referrals")!;
    expect(refs.rowCount).toBe(2);
    expect(refs.getRow(2).getCell(2).value).toBe("Dana");
    expect(refs.getRow(2).getCell(5).value).toBe("'=SUM(1+1) rationale");
    expect(refs.getRow(2).getCell(7).value).toBeInstanceOf(Date);

    // Tasks: the due-today task is listed with a real due date.
    const tasks = wb.getWorksheet("Follow-ups & Tasks")!;
    expect(tasks.rowCount).toBe(2);
    expect(tasks.getRow(2).getCell(2).value).toBe("Call Carol");
    expect(tasks.getRow(2).getCell(3).value).toBeInstanceOf(Date);

    // Companies & People: company row + its contact row.
    const companies = wb.getWorksheet("Companies & People")!;
    expect(companies.rowCount).toBe(3);
    expect(companies.getRow(2).getCell(2).value).toBe("Gamma Inc");
    expect(companies.getRow(3).getCell(10).value).toBe("Carol");
    expect(companies.getRow(3).getCell(16).value).toBe("Connecting");
  });

  it("GET ?format=xlsx as Admin returns a parseable workbook with the right headers", async () => {
    const res = await reportsRoute.GET!(
      new NextRequest("http://localhost/api/reports?period=custom&from=2026-12-08&to=2026-12-08&format=xlsx", {
        headers: { cookie: `${sessionCookieName}=${adminToken}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="pr-partner-report-2026-12-08-to-2026-12-08.xlsx"',
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    expect(wb.worksheets).toHaveLength(6);
    expect(wb.getWorksheet("Activities")!.rowCount).toBe(3);
  });

  it("GET ?format=xlsx as Member → 403; unauthenticated → 401", async () => {
    const memberRes = await reportsRoute.GET!(
      new NextRequest("http://localhost/api/reports?format=xlsx", {
        headers: { cookie: `${sessionCookieName}=${memberToken}` },
      }),
    );
    expect(memberRes.status).toBe(403);
    const anonRes = await reportsRoute.GET!(
      new NextRequest("http://localhost/api/reports?format=xlsx"),
    );
    expect(anonRes.status).toBe(401);
  });
});
