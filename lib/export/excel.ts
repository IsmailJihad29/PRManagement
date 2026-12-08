/**
 * Excel export — builds a real .xlsx workbook (exceljs) for a report.
 *
 * Sheets: Summary, Activities, Requisitions, Candidate Referrals,
 * Follow-ups & Tasks, Companies & People.
 *
 * Rules honoured throughout:
 * - Real Excel date/time and numeric cells — never ambiguous date
 *   strings. Dates are JS Date values with an explicit number format.
 * - Frozen header rows, auto-filters, sensible column widths.
 * - Stable record IDs (_id) in every detail sheet.
 * - Full notes — never silently truncated; note columns wrap text.
 * - Formula-injection escaping: a string value starting with =, +, -,
 *   @, tab or CR is written as literal text by prefixing a single
 *   quote (the same rule as csvEscape in lib/http.ts). Excel treats a
 *   leading apostrophe as a text marker and does not display it.
 */
import ExcelJS from "exceljs";
import type { ReportCohortConversion, ReportKpis, ReportTrendPoint } from "@/lib/types";

export interface ActivityExportRow {
  id: string;
  personName: string;
  company: string;
  requisition: string;
  channel: string;
  direction: string;
  occurredAt: Date | null;
  summary: string;
  outcome: string;
  replyStatus: string;
  nextFollowUp: Date | null;
  actor: string;
}

export interface RequisitionExportRow {
  id: string;
  role: string;
  company: string;
  source: string;
  stage: string;
  collectedAt: Date | null;
  receivedDate: Date | null;
  stageUpdatedAt: Date | null;
  priority: string;
  deadline: Date | null;
  openings: number;
  nextAction: string;
  contactPerson: string;
}

export interface ReferralExportRow {
  id: string;
  candidate: string;
  requisition: string;
  company: string;
  matchRationale: string;
  matchScore?: number;
  referredAt: Date | null;
  interviews: string;
  offerDate: Date | null;
  hireDate: Date | null;
  status: string;
}

export interface TaskExportRow {
  id: string;
  title: string;
  dueDate: Date | null;
  status: string;
  completedAt: Date | null;
  priority: string;
  linked: string;
  assignedTo: string;
}

export interface PersonExportRow {
  id: string;
  name: string;
  role: string;
  company: string;
  email: string;
  phone: string;
  whatsapp: string;
  linkedin: string;
  connectionStatus: string;
}

export interface CompanyExportRow {
  id: string;
  name: string;
  relationshipStatus: string;
  website: string;
  industry: string;
  location: string;
  source: string;
  notes: string;
  people: PersonExportRow[];
}

export interface ReportExportInput {
  template: string;
  period: { key: string; label: string; from: Date; to: Date; timezone: string };
  generatedAt: Date;
  filters: Record<string, string>;
  kpis: ReportKpis;
  cohortConversion: ReportCohortConversion;
  trend: ReportTrendPoint[];
  activities: ActivityExportRow[];
  requisitions: RequisitionExportRow[];
  referrals: ReferralExportRow[];
  tasks: TaskExportRow[];
  companies: CompanyExportRow[];
}

/** Same rule as csvEscape: leading =, +, -, @, tab or CR → literal text. */
export function escapeFormulaValue(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** A string cell value, formula-escaped. */
function safeCell(value: string): string {
  return escapeFormulaValue(value);
}

/** Any row value converted to an Excel cell value (strings formula-escaped). */
function toCellValue(value: unknown): ExcelJS.CellValue {
  if (typeof value === "string") return escapeFormulaValue(value);
  if (value instanceof Date) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  return "";
}

const DATE_FMT = "yyyy-mm-dd";
const DATETIME_FMT = "yyyy-mm-dd hh:mm";

const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFB92ECC" },
};
const HEADER_FONT: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };

interface ColumnDef {
  header: string;
  key: string;
  width: number;
  numFmt?: string;
  wrap?: boolean;
}

function setupSheet(
  wb: ExcelJS.Workbook,
  name: string,
  columns: ColumnDef[],
  rows: readonly unknown[],
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  const headerRow = ws.getRow(1);
  headerRow.font = HEADER_FONT;
  headerRow.fill = HEADER_FILL;
  headerRow.alignment = { vertical: "middle" };
  for (const raw of rows) {
    const row = raw as Record<string, unknown>;
    const values: Record<string, unknown> = {};
    for (const c of columns) {
      values[c.key] = toCellValue(row[c.key]);
    }
    const added = ws.addRow(values);
    for (const c of columns) {
      const cell = added.getCell(c.key);
      if (c.numFmt && cell.value instanceof Date) cell.numFmt = c.numFmt;
      if (c.wrap) cell.alignment = { wrapText: true, vertical: "top" };
    }
  }
  ws.views = [{ state: "frozen", ySplit: 1 }];
  if (rows.length > 0) {
    ws.autoFilter = { from: "A1", to: { row: 1, column: columns.length } };
  }
  return ws;
}

/** Date basis per metric — what "in the period" means for each KPI. */
const DATE_BASIS: { metric: string; dateField: string }[] = [
  { metric: "Outreach attempts", dateField: "Touchpoint.occurredAt" },
  { metric: "Meaningful conversations", dateField: "Touchpoint.occurredAt" },
  { metric: "People / companies contacted", dateField: "Touchpoint.occurredAt" },
  { metric: "Requisitions collected", dateField: "Requisition.collectedAt (fallback createdAt)" },
  { metric: "Stage movements", dateField: "Activity.occurredAt (eventType requisition.stage_changed)" },
  { metric: "Referrals sent", dateField: "CandidateSubmission.referredAt" },
  { metric: "Interviews", dateField: "CandidateSubmission.interviewEvents[].date" },
  { metric: "Offers", dateField: "CandidateSubmission.offerDate" },
  { metric: "Hires", dateField: "CandidateSubmission.hireDate" },
  { metric: "Follow-ups due", dateField: "Task.dueDate within the period, status not Done" },
  { metric: "Follow-ups overdue", dateField: "Task.dueDate before the period start, status not Done" },
  { metric: "Follow-ups completed", dateField: "Task.completedAt" },
  { metric: "Waiting for reply", dateField: "Touchpoint.occurredAt + replyStatus = Waiting for reply" },
  { metric: "Cohort conversion", dateField: "Cohort = requisitions collected in this period; stage events any time after collection" },
];

const METRIC_DEFINITIONS: string[] = [
  "Outreach attempts count touchpoints whose direction is Outbound, plus legacy touchpoints with no direction recorded (the direction field predates them). Inbound touchpoints are NOT counted as attempts.",
  "Meaningful conversations count touchpoints whose outcome (trimmed, case-insensitive) is Connected, Interested, Asked to send CVs or Meeting booked. No answer, Not hiring, Other and empty outcomes do not count.",
  "Stage movements count Activity events (requisition.stage_changed) in the period, grouped by the stage entered (after.status) — never current-stage counts.",
  "Cohort conversion uses ONLY the requisitions collected in this period as its cohort. booked / referred / placed count cohort members with a stage-change event into that stage at any time after collection. Percentages are blank when the cohort is empty — never divide unrelated period counts.",
  "Follow-ups overdue are tasks not Done with a due date before the START of this period.",
];

function fmtDhakaDate(d: Date): string {
  const u = new Date(d.getTime() + 6 * 60 * 60 * 1000);
  return `${u.getUTCFullYear()}-${String(u.getUTCMonth() + 1).padStart(2, "0")}-${String(u.getUTCDate()).padStart(2, "0")}`;
}

function fmtDhakaDateTime(d: Date): string {
  const u = new Date(d.getTime() + 6 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${u.getUTCFullYear()}-${p(u.getUTCMonth() + 1)}-${p(u.getUTCDate())} ${p(u.getUTCHours())}:${p(u.getUTCMinutes())}`;
}

export async function buildReportWorkbook(input: ReportExportInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "PR Partner Relation Management";
  wb.created = input.generatedAt;

  // --- Summary ------------------------------------------------------------
  const summary = wb.addWorksheet("Summary");
  summary.columns = [
    { header: "Field", key: "field", width: 28 },
    { header: "Value", key: "value", width: 90 },
  ];
  const titleRow = summary.getRow(1);
  titleRow.values = { field: "PR Partner Report", value: input.period.label };
  titleRow.font = { bold: true, size: 14 };
  const meta: [string, string][] = [
    ["Template", input.template],
    ["Period", `${input.period.label} (${input.period.key})`],
    ["From (Dhaka)", fmtDhakaDate(input.period.from)],
    ["To (Dhaka)", fmtDhakaDate(input.period.to)],
    ["Timezone", input.period.timezone],
    ["Generated at (Dhaka)", fmtDhakaDateTime(input.generatedAt)],
    [
      "Active filters",
      Object.keys(input.filters).length === 0
        ? "None"
        : Object.entries(input.filters)
            .map(([k, v]) => `${k}: ${v}`)
            .join("; "),
    ],
  ];
  let r = 3;
  for (const [field, value] of meta) {
    summary.getRow(r).values = { field, value: safeCell(value) };
    summary.getRow(r).getCell("field").font = { bold: true };
    r += 1;
  }

  r += 1;
  summary.getRow(r).values = { field: "Key metrics", value: "" };
  summary.getRow(r).font = { bold: true, size: 12 };
  r += 1;
  const k = input.kpis;
  const kpiRows: [string, number | string][] = [
    ["Outreach attempts", k.outreachAttempts],
    ["Meaningful conversations", k.meaningfulConversations],
    ["Unique people contacted", k.uniquePeopleContacted],
    ["Unique companies contacted", k.uniqueCompaniesContacted],
    ["Requisitions collected", k.requisitionsCollected],
    ["Stage movements (total)", k.stageMovementsTotal],
    ...Object.entries(k.stageMovements).map(([s, n]) => [`  → moved to ${s}`, n] as [string, number]),
    ["Referrals sent", k.referralsSent],
    ["Distinct candidates referred", k.distinctCandidatesReferred],
    ["Distinct requisitions referred", k.distinctRequisitionsReferred],
    ["Interviews", k.interviews],
    ["Offers", k.offers],
    ["Hires", k.hires],
    ["Follow-ups due", k.followUpsDue],
    ["Follow-ups overdue", k.followUpsOverdue],
    ["Follow-ups completed", k.followUpsCompleted],
    ["Waiting for reply", k.waitingForReply],
  ];
  for (const [label, value] of kpiRows) {
    summary.getRow(r).values = { field: label, value };
    r += 1;
  }

  const cc = input.cohortConversion;
  r += 1;
  summary.getRow(r).values = { field: cc.label, value: "" };
  summary.getRow(r).font = { bold: true, size: 12 };
  r += 1;
  const cohortRows: [string, number | string][] = [
    ["Cohort size (requisitions collected in this period)", cc.cohortSize],
    ["Cohort booked", cc.booked ?? "—"],
    ["Cohort booked %", cc.bookedPct ?? "—"],
    ["Cohort referred", cc.referred ?? "—"],
    ["Cohort referred %", cc.referredPct ?? "—"],
    ["Cohort placed", cc.placed ?? "—"],
    ["Cohort placed %", cc.placedPct ?? "—"],
  ];
  for (const [label, value] of cohortRows) {
    summary.getRow(r).values = { field: label, value };
    r += 1;
  }

  r += 1;
  summary.getRow(r).values = { field: "Date basis per metric", value: "" };
  summary.getRow(r).font = { bold: true, size: 12 };
  r += 1;
  for (const row of DATE_BASIS) {
    summary.getRow(r).values = { field: row.metric, value: row.dateField };
    r += 1;
  }

  r += 1;
  summary.getRow(r).values = { field: "Metric definitions", value: "" };
  summary.getRow(r).font = { bold: true, size: 12 };
  r += 1;
  for (const def of METRIC_DEFINITIONS) {
    const row = summary.getRow(r);
    row.values = { field: "•", value: def };
    row.getCell("value").alignment = { wrapText: true, vertical: "top" };
    r += 1;
  }

  // --- Activities -----------------------------------------------------------
  setupSheet(
    wb,
    "Activities",
    [
      { header: "ID", key: "id", width: 26 },
      { header: "Person", key: "personName", width: 22 },
      { header: "Company", key: "company", width: 24 },
      { header: "Requisition", key: "requisition", width: 30 },
      { header: "Channel", key: "channel", width: 13 },
      { header: "Direction", key: "direction", width: 11 },
      { header: "Occurred At", key: "occurredAt", width: 18, numFmt: DATETIME_FMT },
      { header: "Summary", key: "summary", width: 60, wrap: true },
      { header: "Outcome", key: "outcome", width: 18 },
      { header: "Reply Status", key: "replyStatus", width: 17 },
      { header: "Next Follow-up", key: "nextFollowUp", width: 14, numFmt: DATE_FMT },
      { header: "Actor", key: "actor", width: 18 },
    ],
    input.activities,
  );

  // --- Requisitions ----------------------------------------------------------
  setupSheet(
    wb,
    "Requisitions",
    [
      { header: "ID", key: "id", width: 26 },
      { header: "Role", key: "role", width: 28 },
      { header: "Company", key: "company", width: 24 },
      { header: "Source", key: "source", width: 12 },
      { header: "Current Stage", key: "stage", width: 14 },
      { header: "Collected At", key: "collectedAt", width: 14, numFmt: DATE_FMT },
      { header: "Received Date", key: "receivedDate", width: 14, numFmt: DATE_FMT },
      { header: "Stage Updated At", key: "stageUpdatedAt", width: 18, numFmt: DATETIME_FMT },
      { header: "Priority", key: "priority", width: 10 },
      { header: "Deadline", key: "deadline", width: 14, numFmt: DATE_FMT },
      { header: "Openings", key: "openings", width: 10 },
      { header: "Next Action", key: "nextAction", width: 40, wrap: true },
      { header: "Contact Person", key: "contactPerson", width: 22 },
    ],
    input.requisitions,
  );

  // --- Candidate Referrals ----------------------------------------------------
  setupSheet(
    wb,
    "Candidate Referrals",
    [
      { header: "ID", key: "id", width: 26 },
      { header: "Candidate", key: "candidate", width: 22 },
      { header: "Requisition", key: "requisition", width: 30 },
      { header: "Company", key: "company", width: 24 },
      { header: "Match Rationale", key: "matchRationale", width: 50, wrap: true },
      { header: "Match Score", key: "matchScore", width: 12 },
      { header: "Referred Date", key: "referredAt", width: 14, numFmt: DATE_FMT },
      { header: "Interviews", key: "interviews", width: 40, wrap: true },
      { header: "Offer Date", key: "offerDate", width: 14, numFmt: DATE_FMT },
      { header: "Hire Date", key: "hireDate", width: 14, numFmt: DATE_FMT },
      { header: "Current Outcome", key: "status", width: 14 },
    ],
    input.referrals,
  );

  // --- Follow-ups & Tasks ------------------------------------------------------
  setupSheet(
    wb,
    "Follow-ups & Tasks",
    [
      { header: "ID", key: "id", width: 26 },
      { header: "Task", key: "title", width: 40, wrap: true },
      { header: "Due Date", key: "dueDate", width: 14, numFmt: DATE_FMT },
      { header: "Status", key: "status", width: 13 },
      { header: "Completion Date", key: "completedAt", width: 16, numFmt: DATE_FMT },
      { header: "Priority", key: "priority", width: 10 },
      { header: "Linked Records", key: "linked", width: 30 },
      { header: "Assigned User", key: "assignedTo", width: 18 },
    ],
    input.tasks,
  );

  // --- Companies & People -------------------------------------------------------
  const companyRows: Record<string, unknown>[] = [];
  for (const c of input.companies) {
    companyRows.push({
      id: c.id,
      name: c.name,
      relationshipStatus: c.relationshipStatus,
      website: c.website,
      industry: c.industry,
      location: c.location,
      source: c.source,
      notes: c.notes,
      peopleCount: c.people.length,
      contactName: "",
      contactRole: "",
      contactEmail: "",
      contactPhone: "",
      contactWhatsapp: "",
      contactLinkedin: "",
      connectionStatus: "",
    });
    for (const p of c.people) {
      companyRows.push({
        id: p.id,
        name: c.name,
        relationshipStatus: "",
        website: "",
        industry: "",
        location: "",
        source: "",
        notes: "",
        peopleCount: "",
        contactName: p.name,
        contactRole: p.role,
        contactEmail: p.email,
        contactPhone: p.phone,
        contactWhatsapp: p.whatsapp,
        contactLinkedin: p.linkedin,
        connectionStatus: p.connectionStatus,
      });
    }
  }
  setupSheet(
    wb,
    "Companies & People",
    [
      { header: "ID", key: "id", width: 26 },
      { header: "Company", key: "name", width: 24 },
      { header: "Relationship Status", key: "relationshipStatus", width: 19 },
      { header: "Website", key: "website", width: 26 },
      { header: "Industry", key: "industry", width: 18 },
      { header: "Location", key: "location", width: 18 },
      { header: "Source", key: "source", width: 12 },
      { header: "Notes", key: "notes", width: 40, wrap: true },
      { header: "People", key: "peopleCount", width: 9 },
      { header: "Contact Name", key: "contactName", width: 22 },
      { header: "Contact Role", key: "contactRole", width: 20 },
      { header: "Contact Email", key: "contactEmail", width: 26 },
      { header: "Contact Phone", key: "contactPhone", width: 16 },
      { header: "Contact WhatsApp", key: "contactWhatsapp", width: 16 },
      { header: "Contact LinkedIn", key: "contactLinkedin", width: 30 },
      { header: "Connection Status", key: "connectionStatus", width: 18 },
    ],
    companyRows,
  );

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as unknown as ArrayBuffer);
}
