/**
 * Text report — a plain-text summary of the currently loaded report,
 * built for copy-paste sharing (no tables, no markup).
 *
 * The builder is pure: it takes the loaded report (same period + filters
 * + template as the visible report) plus the name lists behind its KPIs
 * (fetched from the existing drill-down endpoints — see Dashboard.tsx)
 * and returns one plain-text string. Every company, person, role and
 * number comes from that real report data; nothing is ever invented.
 * A count with no names behind it is still shown as the count, with an
 * honest "…and N more not listed." line, never a made-up name.
 *
 * Two figures have no KPI of their own and are built from the records
 * the report already receives: "Companies referred to" counts the
 * DISTINCT companies among the referralsSent records (never
 * distinctRequisitionsReferred — that counts requisitions, not
 * companies), and "New partners" counts the distinct companies whose
 * requisition moved to Booked in the period (a company becomes a
 * partner when its requisition moves to Booked). No partnership date
 * or status is ever stated beyond what the period's data shows.
 *
 * Empty sections say so briefly ("No requisitions collected today."),
 * and a fully empty period still reads correctly ("No activity recorded
 * on 9 Dec 2026." plus the zero lines), never blank.
 */
import { DHAKA_OFFSET_MS, dhakaDateOf, formatDhakaDay } from "./periods";

/** One drill-down / activity record: _id plus human-readable fields. */
export type TextReportRecord = Record<string, unknown>;

/** The KPI fields the text report reads (all optional — missing means 0). */
export interface TextReportKpis {
  outreachAttempts?: number;
  meaningfulConversations?: number;
  uniquePeopleContacted?: number;
  uniqueCompaniesContacted?: number;
  requisitionsCollected?: number;
  stageMovements?: Record<string, number>;
  stageMovementsTotal?: number;
  referralsSent?: number;
  shortlisted?: number;
  hires?: number;
  followUpsDue?: number;
  followUpsOverdue?: number;
  waitingForReply?: number;
}

export interface TextReportCohort {
  cohortSize?: number | null;
  booked?: number | null;
  bookedPct?: number | null;
}

/**
 * The loaded report, in the shape the API returns (lib/types ReportDTO
 * and the Dashboard's local NewReportData both satisfy this).
 */
export interface TextReportSource {
  template?: string;
  period?: { key?: string; label?: string; from?: string; to?: string };
  kpis?: TextReportKpis;
  cohortConversion?: TextReportCohort | null;
}

/** One stage-movement group: the stage entered + its "Role — Company" lines. */
export interface TextReportStageMoves {
  stage: string;
  items: string[];
}

/** One follow-up: the task title plus its linked "Company · Role" label. */
export interface TextReportFollowUp {
  title: string;
  label?: string;
}

/** One conversation (a touchpoint with a meaningful outcome). */
export interface TextReportConversation {
  /** "Person — Company", or the person name alone when no company. */
  person: string;
  channel?: string;
  /** ISO occurredAt; formatted to Dhaka date + time by the builder. */
  when?: string;
  outcome?: string;
  /** Summary/notes, whitespace-collapsed to one line. */
  notes?: string;
}

/** One referral sent (a CandidateSubmission referred in the period). */
export interface TextReportReferral {
  candidateName?: string;
  company?: string;
  role?: string;
}

/** One hire (a CandidateSubmission with a hireDate in the period). */
export interface TextReportHire {
  candidateName?: string;
  company?: string;
  /** ISO hireDate; formatted to a Dhaka date by the builder. */
  hireDate?: string;
}

/** One new partner: a company whose requisition moved to Booked in the period. */
export interface TextReportPartner {
  company: string;
  /** Roles whose requisition moved to Booked for this company. */
  roles: string[];
}

/** The name lists behind the KPIs (drill-down records, already extracted). */
export interface TextReportDetails {
  /** Company names contacted in the period. */
  companiesContacted: string[];
  /** Names of people talked to in the period. */
  peopleContacted: string[];
  /** Conversations in the period (who, channel, when, outcome, notes). */
  conversations: TextReportConversation[];
  /** "Role — Company" for each requisition collected. */
  requisitionsCollected: string[];
  /** Stage movements, one group per stage entered. */
  stageMovements: TextReportStageMoves[];
  /** New partners this period (Booked movements, grouped by company). */
  newPartners: TextReportPartner[];
  /** "Role — Company" for each resume shortlisted. */
  shortlisted: string[];
  /** Referrals sent in the period (one record per student referred). */
  referrals: TextReportReferral[];
  /** Hires in the period. */
  hires: TextReportHire[];
  /** Follow-ups due in the period. */
  followUpsDue: TextReportFollowUp[];
  /** Follow-ups overdue as of the period. */
  followUpsOverdue: TextReportFollowUp[];
  /** "Person — Company" for each touchpoint waiting for a reply. */
  waitingForReply: string[];
}

/** All-empty details (before the drill-downs have loaded). */
export function emptyTextReportDetails(): TextReportDetails {
  return {
    companiesContacted: [],
    peopleContacted: [],
    conversations: [],
    requisitionsCollected: [],
    stageMovements: [],
    newPartners: [],
    shortlisted: [],
    referrals: [],
    hires: [],
    followUpsDue: [],
    followUpsOverdue: [],
    waitingForReply: [],
  };
}

export const TEXT_REPORT_TEMPLATE_LABELS: Record<string, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  company: "Company Relationship",
  followup: "Follow-up",
  custom: "Custom",
};

/** Stage order for the movement lines (same order as the dashboard). */
export const TEXT_REPORT_STAGE_ORDER = [
  "New",
  "Contacting",
  "Booked",
  "Shortlisting",
  "Referred",
  "Placed",
  "Closed",
] as const;

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function num(v: unknown): number {
  return typeof v === "number" && isFinite(v) ? v : 0;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function dedupe(items: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** "8 Dec 2026" for an ISO instant, in Dhaka wall time. */
export function formatDhakaDate(iso: string): string | undefined {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return formatDhakaDay(dhakaDateOf(d));
}

/** "8 Dec 2026, 15:24" for an ISO instant, in Dhaka wall time. */
export function formatDhakaDateTime(iso: string): string | undefined {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  const { year, month, day } = dhakaDateOf(d);
  const u = new Date(d.getTime() + DHAKA_OFFSET_MS);
  const hh = String(u.getUTCHours()).padStart(2, "0");
  const mm = String(u.getUTCMinutes()).padStart(2, "0");
  return `${day} ${MONTH_SHORT[month]} ${year}, ${hh}:${mm}`;
}

/**
 * Split a stored "Company · Role" label into its parts. The API stores
 * requisition labels as "Company · Role" (entityLabel / requisition
 * fields). Returns null when the label is not in that shape.
 */
export function splitCompanyRole(label: string): { company: string; role: string } | null {
  const parts = label.split(" · ");
  if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
    return { company: parts[0].trim(), role: parts[1].trim() };
  }
  return null;
}

/** "Company · Role" → "Role — Company". Other strings pass through untouched. */
export function flipCompanyRole(label: string): string {
  const p = splitCompanyRole(label);
  return p ? `${p.role} — ${p.company}` : label;
}

/**
 * "Role — Company" for a record. role + company fields win; a stored
 * "Company · Role" label (requisition / entityLabel) is flipped. Returns
 * undefined when the record carries no usable name — callers skip it
 * rather than inventing one.
 */
export function roleCompanyLabel(r: TextReportRecord): string | undefined {
  const role = str(r.role);
  const company = str(r.company);
  if (role && company) return `${role} — ${company}`;
  const labelled = str(r.requisition) ?? str(r.entityLabel);
  if (labelled) return flipCompanyRole(labelled);
  if (role) return role;
  if (company) return company;
  return undefined;
}

/** "Person — Company" for a record (person name alone when no company). */
export function personCompanyLabel(r: TextReportRecord): string | undefined {
  const person = str(r.personName) ?? str(r.name) ?? str(r.candidateName);
  const company = str(r.company);
  if (person && company) return `${person} — ${company}`;
  if (person) return person;
  return undefined;
}

/** Company names from uniqueCompaniesContacted drill-down records. */
export function companiesFromRecords(records: TextReportRecord[]): string[] {
  return dedupe(records.map((r) => str(r.company) ?? str(r.name)));
}

/** People names from uniquePeopleContacted drill-down records. */
export function peopleFromRecords(records: TextReportRecord[]): string[] {
  return dedupe(records.map((r) => str(r.personName) ?? str(r.name)));
}

/** One line per conversation, from meaningfulConversations drill-down records. */
export function conversationsFromRecords(records: TextReportRecord[]): TextReportConversation[] {
  const out: TextReportConversation[] = [];
  for (const r of records) {
    const person = personCompanyLabel(r);
    if (!person) continue;
    const notes = str(r.summary) ?? str(r.notes);
    out.push({
      person,
      channel: str(r.channel) ?? str(r.type),
      when: str(r.occurredAt),
      outcome: str(r.outcome),
      notes: notes ? notes.replace(/\s+/g, " ").trim() : undefined,
    });
  }
  return out;
}

/** "Role — Company" lines from requisitionsCollected drill-down records. */
export function requisitionsFromRecords(records: TextReportRecord[]): string[] {
  return dedupe(records.map(roleCompanyLabel));
}

/** "Role — Company" lines from shortlisted submission records. */
export function submissionsFromRecords(records: TextReportRecord[]): string[] {
  return dedupe(records.map(roleCompanyLabel));
}

/** "Role — Company" lines from stageMovements:<Stage> drill-down records. */
export function stageItemsFromRecords(records: TextReportRecord[]): string[] {
  return dedupe(records.map(roleCompanyLabel));
}

/**
 * New partners from stageMovements:Booked drill-down records: distinct
 * companies whose requisition moved to Booked, with the roles that moved.
 * Records without a usable "Company · Role" label are skipped — a
 * partnership is only ever stated from the period's own data.
 */
export function partnersFromBookedRecords(records: TextReportRecord[]): TextReportPartner[] {
  const byCompany = new Map<string, string[]>();
  for (const r of records) {
    const labelled = str(r.entityLabel) ?? str(r.requisition);
    const split = labelled ? splitCompanyRole(labelled) : null;
    const company = str(r.company) ?? split?.company;
    const role = str(r.role) ?? split?.role;
    if (!company) continue;
    const roles = byCompany.get(company) ?? [];
    if (role && !roles.includes(role)) roles.push(role);
    byCompany.set(company, roles);
  }
  return [...byCompany.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([company, roles]) => ({ company, roles }));
}

/** Referral records from referralsSent drill-down records. */
export function referralsFromRecords(records: TextReportRecord[]): TextReportReferral[] {
  return records.map((r) => ({
    candidateName: str(r.candidateName),
    company: str(r.company),
    role: str(r.role),
  }));
}

/** Hire records from hires drill-down records. */
export function hiresFromRecords(records: TextReportRecord[]): TextReportHire[] {
  return records.map((r) => ({
    candidateName: str(r.candidateName),
    company: str(r.company),
    hireDate: str(r.hireDate),
  }));
}

/** Follow-ups from followUpsDue / followUpsOverdue task records. */
export function followUpsFromRecords(records: TextReportRecord[]): TextReportFollowUp[] {
  const out: TextReportFollowUp[] = [];
  for (const r of records) {
    const label = str(r.relatedLabel);
    const title = str(r.title) ?? label;
    if (!title) continue;
    out.push(label && title !== label ? { title, label } : { title });
  }
  return out;
}

/**
 * "Person — Company" lines for touchpoints still waiting for a reply,
 * from the period's touchpoint records (the default report records).
 */
export function waitingForReplyFromRecords(records: TextReportRecord[]): string[] {
  return dedupe(
    records
      .filter((r) => (str(r.replyStatus) ?? "").toLowerCase() === "waiting for reply")
      .map(personCompanyLabel),
  );
}

/**
 * "on 9 Dec 2026" for a single-day period, "in this period" otherwise —
 * the phrase for the empty-period line and the empty-section lines.
 */
function emptyPeriodPhrase(report: TextReportSource | null | undefined): string {
  const from = report?.period?.from;
  const to = report?.period?.to;
  if (from && to) {
    const a = dhakaDateOf(new Date(from));
    const b = dhakaDateOf(new Date(to));
    if (a.year === b.year && a.month === b.month && a.day === b.day) {
      return `on ${formatDhakaDay(a)}`;
    }
  }
  return "in this period";
}

/** Period-aware phrase for the empty-section lines: "today" for today,
 * "yesterday" for yesterday, "this week" / "last week" / "this month" /
 * "last month" for those periods, "in this period" for custom / unknown.
 * Keyed off the PERIOD, not the template: the template can be "daily"
 * while the period is a whole month, and "today" would then be wrong. */
function emptySectionPhrase(periodKey: string | undefined): string {
  switch (periodKey) {
    case "today":
      return "today";
    case "yesterday":
      return "yesterday";
    case "this-week":
      return "this week";
    case "last-week":
      return "last week";
    case "this-month":
      return "this month";
    case "last-month":
      return "last month";
    default:
      return "in this period";
  }
}

function stageMovementsTotal(kpis: TextReportKpis): number {
  if (typeof kpis.stageMovementsTotal === "number") return kpis.stageMovementsTotal;
  return Object.values(kpis.stageMovements ?? {}).reduce((a, b) => a + num(b), 0);
}

function sortStageGroups(groups: TextReportStageMoves[]): TextReportStageMoves[] {
  const order = new Map<string, number>(
    TEXT_REPORT_STAGE_ORDER.map((s, i) => [s, i] as [string, number]),
  );
  return [...groups].sort(
    (a, b) => (order.get(a.stage) ?? 99) - (order.get(b.stage) ?? 99),
  );
}

/** "Role — Company" (or the best available label) for one referral record. */
function referralLine(r: TextReportReferral): string | undefined {
  if (r.role && r.company) return `${r.role} — ${r.company}`;
  if (r.role) return r.role;
  if (r.company) return r.company;
  return r.candidateName;
}

/** "Candidate — Company (hired 8 Dec 2026)" for one hire record. */
function hireLine(h: TextReportHire): string | undefined {
  const who = h.candidateName && h.company
    ? `${h.candidateName} — ${h.company}`
    : h.candidateName ?? h.company;
  if (!who) return undefined;
  const date = h.hireDate ? formatDhakaDate(h.hireDate) : undefined;
  return date ? `${who} (hired ${date})` : who;
}

/**
 * One line per conversation: "Person — Company · Channel · 8 Dec 2026,
 * 10:30 · Outcome — notes", leaving out any part the record does not have.
 */
function conversationLine(c: TextReportConversation): string {
  const parts = [c.person];
  if (c.channel) parts.push(c.channel);
  const when = c.when ? formatDhakaDateTime(c.when) : undefined;
  if (when) parts.push(when);
  if (c.outcome) parts.push(c.outcome);
  const line = parts.join(" · ");
  return c.notes ? `${line} — ${c.notes}` : line;
}

/**
 * Build the plain-text report. Sections, in order: title, companies
 * contacted, people talked to, conversations, requisitions collected,
 * stage movements, new partners, shortlisted, referrals sent, companies
 * referred to, referrals by company, hires, follow-ups due, follow-ups
 * overdue, waiting for reply, cohort line. Nothing is skipped; empty
 * sections say so briefly.
 */
export function buildTextReport(
  report: TextReportSource | null | undefined,
  details: TextReportDetails = emptyTextReportDetails(),
): string {
  const template = report?.template ?? "daily";
  const templateLabel = TEXT_REPORT_TEMPLATE_LABELS[template] ?? "Daily";
  const periodLabel = report?.period?.label ?? "";
  const title = periodLabel ? `${templateLabel} Report — ${periodLabel}` : `${templateLabel} Report`;
  const kpis = report?.kpis ?? {};
  const when = emptySectionPhrase(report?.period?.key);

  const companiesCount = num(kpis.uniqueCompaniesContacted);
  const peopleCount = num(kpis.uniquePeopleContacted);
  const conversationsCount = num(kpis.meaningfulConversations);
  const reqsCount = num(kpis.requisitionsCollected);
  const movesTotal = stageMovementsTotal(kpis);
  const shortlistedCount = num(kpis.shortlisted);
  const referralsCount = num(kpis.referralsSent);
  const hiresCount = num(kpis.hires);
  const dueCount = num(kpis.followUpsDue);
  const overdueCount = num(kpis.followUpsOverdue);
  const waitingCount = num(kpis.waitingForReply);

  const isEmpty =
    num(kpis.outreachAttempts) === 0 &&
    conversationsCount === 0 &&
    companiesCount === 0 &&
    peopleCount === 0 &&
    reqsCount === 0 &&
    movesTotal === 0 &&
    shortlistedCount === 0 &&
    referralsCount === 0 &&
    hiresCount === 0 &&
    dueCount === 0 &&
    overdueCount === 0 &&
    waitingCount === 0;

  const sections: string[][] = [[title]];
  if (isEmpty) {
    sections.push([`No activity recorded ${emptyPeriodPhrase(report)}.`]);
  }

  const bulletSection = (
    header: string,
    items: string[],
    count: number,
    emptyLine: string,
  ): string[] => {
    const lines = [header];
    if (items.length > 0) {
      lines.push(...items.map((item) => `- ${item}`));
      if (items.length < count) {
        lines.push(`…and ${count - items.length} more not listed.`);
      }
    } else if (count > 0) {
      lines.push(`…and ${count} more not listed.`);
    } else {
      lines.push(emptyLine);
    }
    return lines;
  };

  sections.push(
    bulletSection(
      `Companies contacted: ${companiesCount}`,
      details.companiesContacted,
      companiesCount,
      `No companies contacted ${when}.`,
    ),
  );
  sections.push(
    bulletSection(
      `People contacted: ${peopleCount}`,
      details.peopleContacted,
      peopleCount,
      `No conversations ${when}.`,
    ),
  );
  sections.push(
    bulletSection(
      `Conversations: ${conversationsCount}`,
      details.conversations.map(conversationLine),
      conversationsCount,
      "No conversations recorded.",
    ),
  );
  sections.push(
    bulletSection(
      `Requisitions collected: ${reqsCount}`,
      details.requisitionsCollected,
      reqsCount,
      `No requisitions collected ${when}.`,
    ),
  );

  // Stage movements: one line per stage entered, in dashboard stage order.
  // Groups come from the KPI counts — the text always matches the visible
  // report; the fetched items only supply the names behind each count.
  const moveLines: string[] = ["Stage movements:"];
  const groups = sortStageGroups(
    (details.stageMovements ?? []).filter((g) => num(kpis.stageMovements?.[g.stage]) > 0),
  );
  if (groups.length === 0) {
    moveLines.push(`No stage movements ${when}.`);
  } else {
    for (const g of groups) {
      const count = num(kpis.stageMovements?.[g.stage]);
      const shown = g.items;
      let line = `${g.stage} ${count}: ${shown.join(", ")}`;
      if (shown.length === 0 && count > 0) {
        line = `${g.stage} ${count}: …and ${count} more not listed.`;
      } else if (shown.length > 0 && shown.length < count) {
        line += `, and ${count - shown.length} more not listed.`;
      }
      moveLines.push(line);
    }
  }
  sections.push(moveLines);

  // New partners: distinct companies whose requisition moved to Booked
  // in this period. The count is the derived company count, not a KPI.
  const partnerLines = details.newPartners.map((p) =>
    p.roles.length > 0 ? `- ${p.company} — ${p.roles.join(", ")}` : `- ${p.company}`,
  );
  sections.push(
    bulletSection(
      `New partners: ${details.newPartners.length}`,
      partnerLines.map((l) => l.slice(2)),
      details.newPartners.length,
      `No new partners ${when}.`,
    ),
  );

  sections.push(
    bulletSection(
      `Shortlisted: ${shortlistedCount}`,
      details.shortlisted,
      shortlistedCount,
      `No resumes shortlisted ${when}.`,
    ),
  );

  // One line per referral record — deliberately NOT deduped: two
  // students referred to the same role + company are two referrals,
  // and collapsing them would undercount the lines against the KPI.
  const referralLines = details.referrals.flatMap((r) => {
    const line = referralLine(r);
    return line ? [line] : [];
  });
  sections.push(
    bulletSection(
      `Referrals sent: ${referralsCount}`,
      referralLines,
      referralsCount,
      `No referrals sent ${when}.`,
    ),
  );

  // Companies referred to: DISTINCT companies among the referral
  // records — never distinctRequisitionsReferred (requisitions ≠ companies).
  const referredCompanies = dedupe(details.referrals.map((r) => r.company)).sort((a, b) =>
    a.localeCompare(b),
  );
  sections.push(
    bulletSection(
      `Companies referred to: ${referredCompanies.length}`,
      referredCompanies,
      referredCompanies.length,
      `No companies referred to ${when}.`,
    ),
  );

  // Per-company referral breakdown: "Company X — N students".
  const byCompany = new Map<string, number>();
  for (const r of details.referrals) {
    if (!r.company) continue;
    byCompany.set(r.company, (byCompany.get(r.company) ?? 0) + 1);
  }
  const breakdown = [...byCompany.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([company, n]) => `- ${company} — ${n} student${n === 1 ? "" : "s"}`);
  sections.push(
    breakdown.length > 0
      ? ["Referrals by company:", ...breakdown]
      : ["Referrals by company:", details.referrals.length > 0
        ? "Company names were not recorded for these referrals."
        : `No referrals sent ${when}.`],
  );

  const hireLines = dedupe(details.hires.map(hireLine));
  sections.push(
    bulletSection(
      `Hires: ${hiresCount}`,
      hireLines,
      hiresCount,
      `No hires ${when}.`,
    ),
  );

  sections.push(
    bulletSection(
      `Follow-ups due: ${dueCount}`,
      details.followUpsDue.map((f) => (f.label ? `${f.title} — ${f.label}` : f.title)),
      dueCount,
      `No follow-ups due ${when}.`,
    ),
  );
  sections.push(
    bulletSection(
      `Follow-ups overdue: ${overdueCount}`,
      details.followUpsOverdue.map((f) => (f.label ? `${f.title} — ${f.label}` : f.title)),
      overdueCount,
      "No overdue follow-ups.",
    ),
  );
  sections.push(
    bulletSection(
      `Waiting for reply: ${waitingCount}`,
      details.waitingForReply,
      waitingCount,
      "No one waiting for a reply.",
    ),
  );

  const cohort = report?.cohortConversion;
  const cohortSize = num(cohort?.cohortSize);
  if (cohortSize > 0) {
    sections.push([
      `Out of ${cohortSize} collected, ${num(cohort?.booked)} booked (${num(cohort?.bookedPct)}%).`,
    ]);
  } else {
    sections.push(["No requisitions collected in this period."]);
  }

  return sections.map((s) => s.join("\n")).join("\n\n");
}
