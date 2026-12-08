#!/usr/bin/env node
/**
 * Demo / staging seed data for the Reports phase — PR Partner Relation Management.
 *
 * Usage (ONLY against an in-memory staging MongoDB, after seed + migrate):
 *   MONGODB_URI=<memory-mongo-uri> node scripts/seed-demo-data.mjs
 *
 *   Typical full staging setup:
 *     1. node scripts/seed-staging.mjs            (or seedBackup() from staging-db.mjs)
 *     2. MONGODB_URI=<uri> node scripts/migrate-phase1.mjs --apply
 *     3. MONGODB_URI=<uri> node scripts/seed-demo-data.mjs   (this script)
 *
 * Safety:
 * - NEVER run against production or live Atlas. The script refuses any URI
 *   containing "mongodb.net" (Atlas) and requires MONGODB_URI to be set
 *   explicitly. It touches no app source (lib/, app/, components/) and no
 *   other file — this script is the only file it owns.
 * - IDEMPOTENT: a re-run first deletes every previously inserted demo
 *   document (see cleanup rules below) and then inserts fresh. Backup
 *   documents are never deleted. The only backup documents ever UPDATED are
 *   the 3 requisitions whose stage is moved (status + stageUpdatedAt only),
 *   and re-running re-applies the same final status, so a second run leaves
 *   identical counts.
 * - ALL demo data is clearly fake / staging-only: every free-text note,
 *   summary, title and description is prefixed "[DEMO] ", demo candidates
 *   are named "Demo Candidate A/B/C/D", the demo contact is "Demo Person",
 *   demo requisition roles are prefixed "[DEMO] ", and demo Activity events
 *   carry metadata.demo === true. The ONE exception is the CSV
 *   formula-injection test touchpoint, whose notes field must literally
 *   start with "=2+2" (see below) — that touchpoint is identifiable as demo
 *   because it belongs to "Demo Person" at ZeroSoft, and cleanup matches it
 *   by its "=2+2" notes prefix as well as by its demo person.
 *
 * Baseline (Phase 0 backup, restored by seedBackup + migrate-phase1 --apply):
 *   12 requisitions / 3 people / 1 touchpoint / 0 candidates / 0 tasks /
 *   5 activities. After this script runs, totals grow by exactly:
 *   requisitions 12 -> 14 (+2 demo) | people 3 -> 4 (+1 "Demo Person") |
 *   touchpoints 1 -> 16 (+15) | candidates 0 -> 4 (+4) |
 *   candidatesubmissions 0 -> 4 (+4) | tasks 0 -> 4 (+4) |
 *   activities 5 -> 9 (+4 stage_changed events) | companies 12 -> 12 (unchanged;
 *   the 12 Company records are created by the Phase 1 migration).
 *
 * Dates: EVERY demo date is computed relative to `new Date()` (run day =
 * "today", Asia/Dhaka, UTC+6) so the data stays meaningful whenever it runs.
 * Periods (Dhaka calendar days, week starts Sunday). Full calendar
 * periods, matching the Reports backend (lib/reports/periods.ts):
 *   today     = [00:00 today, 00:00 tomorrow)
 *   yesterday = [00:00 yesterday, 00:00 today)
 *   this-week = [00:00 Sunday of this week, 00:00 Sunday of next week)
 *   last-week = [00:00 Sunday of last week, 00:00 Sunday of this week)
 *   this-month = [00:00 1st of this month, 00:00 1st of next month)
 *
 * Definitions used by demoExpectations():
 * - outreachAttempts: touchpoints with direction === "Outbound" in the period.
 *   (The 1 backup touchpoint has NO direction field — pre-Phase-1 docs never
 *   stored one — so it is NOT counted as an attempt. If the Reports phase
 *   decides direction-less docs count as attempts, add +1 to this-week and
 *   +1 to this-month outreachAttempts.)
 * - meaningfulConversations: touchpoints in the period whose outcome is one of
 *   Connected / Interested / Meeting booked / Asked to send CVs. "No answer"
 *   and "Not hiring" are NOT meaningful. Direction does not matter: an
 *   Inbound touchpoint counts as a conversation but never as an attempt.
 * - uniquePeopleContacted / uniqueCompaniesContacted: distinct person /
 *   company among touchpoints in the period.
 * - requisitionsCollected: requisitions whose collectedAt is in the period.
 * - stageMovementsByStage: requisition.stage_changed Activity events whose
 *   occurredAt is in the period, counted by the AFTER status. Only stages
 *   with count > 0 appear; {} when none.
 * - referralsSent: CandidateSubmissions whose referredAt is in the period.
 * - distinctCandidatesReferred: distinct candidates among those referrals.
 * - interviews: CandidateSubmission.interviewEvents whose date is in the period.
 * - hires: CandidateSubmissions whose hireDate is in the period.
 * - followUpsDue: OPEN (not Done) tasks whose dueDate is in the period.
 * - followUpsOverdue: OPEN tasks whose dueDate is BEFORE the period starts.
 * - followUpsCompleted: Done tasks whose completedAt is in the period.
 *
 * Demo design (all dates relative to run day; "D-n" = n days before today):
 * - Touchpoints (15): today 3 (Outbound Connected, Outbound Interested,
 *   Outbound No answer); yesterday 2 (Outbound Meeting booked, Inbound Asked
 *   to send CVs); rest of this week, Sunday, 2 Outbound (Connected,
 *   Not hiring); last week 4 (Outbound Connected, Outbound Interested,
 *   Outbound No answer, Inbound Connected); earlier this month 2 Outbound
 *   (Connected, Meeting booked); older 2 Outbound (Connected, No answer).
 *   Channels vary across Phone Call / WhatsApp / Email / LinkedIn. People
 *   used: Rakibul Islam (US-Bangla Airlines), Nishat Sultana Marha
 *   (ReachSavvy Solutions Limited), Nahid Bhai (Strativ AB). The formula-test
 *   touchpoint is one of the two OLDER ones (D-30, Demo Person at ZeroSoft,
 *   notes "=2+2 demo formula test") so it sits outside every test period.
 * - Stage movements (4 events on 3 backup requisitions):
 *   ZeroSoft "Junior Developers": New -> Contacting, D-2.
 *   Strativ AB "Full Stack Magento Developer": Contacting -> Booked, D-5.
 *   CSI Smart Tech "Full Stack Developer Intern": New -> Contacting, D-10,
 *   then Contacting -> Booked, D-8. Each event updates the requisition's
 *   status + stageUpdatedAt to match, so history stays consistent.
 * - Candidates + submissions (4): A "Demo Candidate A" Shortlisted (no
 *   referredAt); B "Demo Candidate B" CV Sent, referredAt D-2; C "Demo
 *   Candidate C" Interview, referredAt D-6, one interviewEvent D-1; D "Demo
 *   Candidate D" Hired, referredAt D-12, hireDate D-5.
 * - Tasks (4): (1) due today, Open; (2) due D-3, Open (overdue); (3) due
 *   yesterday, Done, completedAt yesterday; (4) due D+10, Open. Task (4)
 *   falls inside the full calendar month, so it counts in this-month
 *   followUpsDue (but not in this-week, which ends Saturday).
 * - Requisitions (2): "[DEMO] Junior Developer" at Strativ AB, collectedAt
 *   today; "[DEMO] Support Engineer" at US-Bangla Airlines, collectedAt D-9.
 *
 * EXPECTED KPIs (what demoExpectations() returns) — TOTALS, i.e. demo data
 * PLUS the Phase 0 baseline docs that also fall in each period. The baseline
 * contribution is fixed historical fact from the backup (verified 2026-12-08):
 *   - 12 backup requisitions collected 2026-12-03 -> +12 requisitionsCollected
 *     in last-week and this-month.
 *   - 1 backup touchpoint, 2026-12-06 06:00 Dhaka, no direction, outcome "" ->
 *     +1 outreach attempt in this-week / this-month (missing direction
 *     counts as an attempt per the frozen Reports rule); +0 meaningful
 *     ("" outcome); Rakibul Islam / US-Bangla Airlines already in the
 *     demo sets, so +0 unique people/companies.
 *   - 3 backup stage_changed events, all 2026-12-07 (yesterday when run on
 *     2026-12-08): New -> Contacting x2, Contacting -> Booked x1 ->
 *     +{Contacting: 2, Booked: 1} in yesterday / this-week / this-month.
 *     The migrated docs carry NO before/after fields, so the to-stage is
 *     derived by parsing the legacy action text ("Moved to X") via
 *     stageAfterOfEvent() — a Reports query grouping by after.status alone
 *     would see these 3 as unknown.
 * A report query against the seeded staging DB sees ALL of these, so the
 * expectations below are totals. (Demo-only deltas are listed after the table.)
 *
 * Verified for a run on Tue 2026-12-08 (Dhaka). If run on another date, the
 * table shifts exactly as demoExpectations(now) computes it — the function,
 * not this comment, is authoritative for other run dates.
 *
 * | KPI                       | today (Dec 8) | yesterday (Dec 7) | this-week (Dec 6-12) | last-week (Nov 29-Dec 5) | this-month (Dec 1-31) |
 * |---------------------------|---------------|-------------------|---------------------|--------------------------|----------------------|
 * | outreachAttempts          | 3             | 1                 | 7                   | 5                        | 12                   |
 * | meaningfulConversations   | 2             | 2                 | 5                   | 5                        | 10                   |
 * | uniquePeopleContacted     | 3             | 2                 | 3                   | 3                        | 3                    |
 * | uniqueCompaniesContacted  | 3             | 2                 | 3                   | 3                        | 3                    |
 * | requisitionsCollected     | 1             | 0                 | 1                   | 13                       | 13                   |
 * | stageMovementsByStage     | {}            | {Contacting: 2, Booked: 1} | {Contacting: 3, Booked: 1} | {Booked: 2}     | {Contacting: 3, Booked: 2} |
 * | referralsSent             | 0             | 0                 | 1                   | 1                        | 2                    |
 * | shortlisted               | 0             | 0                 | 1                   | 2                        | 3                    |
 * | distinctCandidatesReferred| 0             | 0                 | 1                   | 1                        | 2                    |
 * | interviews                | 0             | 1                 | 1                   | 0                        | 1                    |
 * | hires                     | 0             | 0                 | 0                   | 1                        | 1                    |
 * | followUpsDue              | 1             | 0                 | 1                   | 1                        | 3                    |
 * | followUpsOverdue          | 1             | 1                 | 1                   | 0                        | 0                    |
 * | followUpsCompleted        | 0             | 1                 | 1                   | 0                        | 1                    |
 *
 * Demo-only deltas (same columns; what the demo inserts alone contribute):
 *   outreachAttempts:          3, 1, 6, 5, 11   (baseline adds +1 attempt in this-week and this-month)
 *   shortlisted:               0, 0, 1, 2, 3    (baseline adds 0 — no submissions)
 *   meaningfulConversations:   2, 2, 5, 5, 10   (baseline adds 0)
 *   uniquePeople/Companies:    3/3, 2/2, 3/3, 3/3, 3/3 (baseline adds 0)
 *   requisitionsCollected:     1, 0, 1, 1, 1    (baseline adds 0, 0, 0, 12, 12)
 *   stageMovementsByStage:     {}, {}, {Contacting: 1}, {Booked: 2}, {Contacting: 1, Booked: 1}
 *                              (baseline adds {Contacting: 2, Booked: 1} to yesterday / this-week / this-month)
 *   referrals / distinct / interviews / hires / follow-ups: identical to the
 *   totals above (baseline has no candidates, submissions or tasks).
 * Rolling-window sanity checks (demo design): referrals in last 7 days = 2
 * (B, C); referrals in last 30 days = 3 (B, C, D); interviews in last 7
 * days = 1; hires in last 7 days = 1.
 *
 * Known deviations / judgement calls (see also the task report):
 * 1. The formula-test touchpoint is folded into the two "older" touchpoints
 *    instead of being a 16th touchpoint, so the per-period counts above hold
 *    exactly. It is placed D-30, outside every test period.
 * 2. "Earlier this month but before last week" has NO date on 2026-12-08:
 *    Dec 1-5 are all inside last week (Nov 29-Dec 5). Those 2 touchpoints
 *    are placed on the 2nd/3rd of the month and therefore land in last-week
 *    on this run date. demoExpectations() classifies by actual date, so the
 *    numbers stay exact on any run date.
 * 3. `direction` is NOT a field in the Mongoose Touchpoint schema
 *    (lib/models.ts) — the Reports phase has no direction column yet. This
 *    script stores direction as a plain document field via the native driver
 *    (exactly like staging-db.mjs seeds raw docs), so the Reports phase must
 *    add `direction` to the schema or read touchpoints with lean()/native
 *    queries to see it.
 * 4. Activity has no `summary` field — the brief's "summary text" is stored
 *    as `action` (human-readable summary) and repeated in `details`.
 * 5. Task has no `notes`/`summary` field — "[DEMO] " is prefixed to both
 *    `title` and `description`, and cleanup matches either.
 * 6. On a re-run, stage events reuse the DESIGN before/after statuses (not
 *    the requisition's current status, which the previous run already moved),
 *    so re-runs are idempotent and the final requisition state always matches
 *    the last event's after-status.
 * 7. Rest-of-week touchpoints are placed on the Sunday of the current week.
 *    If the script ever runs on a Sunday or Monday, that Sunday IS today or
 *    yesterday — the classifier still keeps expectations exact, but the
 *    "rest of week" bucket merges into today/yesterday. Canonical run days
 *    are Tuesday-Saturday.
 * 8. "Earlier this month" touchpoints are placed on the 2nd/3rd of the month;
 *    on a run in the first 3 days of a month one of them can land after
 *    today. Again the classifier keeps expectations exact.
 * 9. The 3 baseline stage events have no before/after in the DB (the Phase 1
 *    migration does not parse the legacy "Moved to ..." text). Expectations
 *    count their true to-stages via stageAfterOfEvent(), which parses the
 *    action/details text. The Reports phase must do the same parse, or the
 *    migration should backfill before/after — otherwise those 3 movements
 *    are invisible to an after.status grouping.
 */

import mongoose from "mongoose";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------------------
// Value lists copied from lib/models.ts (this standalone ESM script cannot
// import the TypeScript lib files — same approach as migrate-phase1.mjs).
// Keep in sync with lib/models.ts if the enums ever change.
// ---------------------------------------------------------------------------
export const TOUCHPOINT_TYPES = [
  "Email",
  "WhatsApp",
  "Phone Call",
  "Meeting",
  "LinkedIn",
  "Visit",
  "Other",
];
export const TOUCHPOINT_OUTCOMES = [
  "Connected",
  "No answer",
  "Interested",
  "Not hiring",
  "Asked to send CVs",
  "Meeting booked",
  "Other",
];
export const REPLY_STATUSES = ["Waiting for reply", "Replied", "No reply yet"];
export const SUBMISSION_STATUSES = [
  "Matched",
  "Shortlisted",
  "CV Sent",
  "Interview",
  "Offer",
  "Hired",
  "Rejected",
  "Withdrawn",
  "On Hold",
];
export const REQUISITION_STAGES = [
  "New",
  "Contacting",
  "Booked",
  "Shortlisting",
  "Referred",
  "Placed",
  "Closed",
];

/** Outcomes that count as a meaningful conversation (see header). */
export const MEANINGFUL_OUTCOMES = [
  "Connected",
  "Interested",
  "Meeting booked",
  "Asked to send CVs",
];

// ---------------------------------------------------------------------------
// Dhaka (Asia/Dhaka, UTC+6) calendar helpers. Bangladesh observes no DST, so
// a fixed +6h offset is exact — no Intl/timezone-database dependence.
// ---------------------------------------------------------------------------
const DAY_MS = 24 * 60 * 60 * 1000;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

/** Dhaka calendar fields { year, month (1-12), day, weekday (0=Sun..6=Sat) }. */
function dhakaFields(date) {
  const shifted = new Date(date.getTime() + DHAKA_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

/** UTC instant of 00:00 Dhaka on the Dhaka-calendar day containing `date`. */
function dhakaDayStart(date) {
  const f = dhakaFields(date);
  return Date.UTC(f.year, f.month - 1, f.day) - DHAKA_OFFSET_MS;
}

/** UTC instant of hh:mm Dhaka on the day starting at `dayStartUtc`. */
function dhakaAt(dayStartUtc, hh, mm = 0) {
  return new Date(dayStartUtc + (hh * 60 + mm) * 60 * 1000);
}

/**
 * Period boundaries for a run day, as [start, end) UTC instants (Date objects).
 * Exported so verification harnesses can query the DB with identical ranges.
 */
export function dhakaPeriods(now = new Date()) {
  const todayStart = dhakaDayStart(now);
  const f = dhakaFields(now);
  const weekStart = todayStart - f.weekday * DAY_MS;
  const monthStart = Date.UTC(f.year, f.month - 1, 1) - DHAKA_OFFSET_MS;
  const nextMonthStart = Date.UTC(f.year, f.month, 1) - DHAKA_OFFSET_MS;
  const tomorrowStart = todayStart + DAY_MS;
  return {
    today: { start: new Date(todayStart), end: new Date(tomorrowStart) },
    yesterday: {
      start: new Date(todayStart - DAY_MS),
      end: new Date(todayStart),
    },
    // Full calendar periods, matching the Reports backend (lib/reports/periods.ts):
    // "this week" runs Sunday–Saturday and "this month" runs 1st–last day,
    // even when the run day is mid-period. A task due later in the month
    // (e.g. D+10) therefore counts as due in this-month.
    thisWeek: { start: new Date(weekStart), end: new Date(weekStart + 7 * DAY_MS) },
    lastWeek: { start: new Date(weekStart - 7 * DAY_MS), end: new Date(weekStart) },
    thisMonth: { start: new Date(monthStart), end: new Date(nextMonthStart) },
  };
}

const inPeriod = (date, period) =>
  date >= period.start.getTime() && date < period.end.getTime();

/**
 * The "to" stage of a stage_changed Activity event. Prefers the structured
 * `after.status` (all demo events and all Phase 1-native events have it);
 * falls back to parsing the legacy free-text action ("Moved to X") or
 * details ("Stage: A → B") that the Phase 1 migration left on the 3 backup
 * events; returns "Unknown" when neither exists. The Reports phase needs
 * this same fallback (or a migration backfill) to count legacy movements.
 */
export function stageAfterOfEvent(ev) {
  if (ev?.after?.status) return ev.after.status;
  const fromAction = typeof ev?.action === "string" && ev.action.match(/^Moved to (.+)$/);
  if (fromAction) return fromAction[1].trim();
  const fromDetails = typeof ev?.details === "string" && ev.details.match(/→\s*(.+)$/);
  if (fromDetails) return fromDetails[1].trim();
  return "Unknown";
}

// ---------------------------------------------------------------------------
// Fixed baseline facts from the Phase 0 backup (verified 2026-12-08).
// These docs already sit in the DB after seedBackup + migrate-phase1 --apply
// and fall inside the test periods, so exact expectations must include them.
// ---------------------------------------------------------------------------
const BASELINE = {
  // 12 backup requisitions, all received/collected 2026-12-03 (migration
  // backfills collectedAt from receivedDate).
  requisitionsCollectedAt: new Date("2026-12-03T00:00:00.000Z").getTime(),
  requisitionsCollectedCount: 12,
  // 1 backup touchpoint: 2026-12-06T00:00:00Z (06:00 Dhaka), NO direction
  // field, outcome "", person Rakibul Islam, company US-Bangla Airlines.
  touchpoint: {
    at: new Date("2026-12-06T00:00:00.000Z").getTime(),
    direction: null,
    outcome: "",
    personKey: "Rakibul Islam",
    companyKey: "US-Bangla Airlines",
  },
  // 3 backup stage_changed events (migration maps "Moved to ..." actions and
  // backfills occurredAt from createdAt), all 2026-12-07. NOTE: the migrated
  // docs carry NO before/after fields — the to-stage lives only in the
  // free-text `action` ("Moved to Contacting") / `details`
  // ("Stage: New → Contacting"). demoExpectations() therefore derives the
  // after-stage with stageAfterOfEvent() (same parse a Reports query must
  // do); a query grouping by after.status alone would see these 3 as
  // unknown. If the Reports phase wants them machine-readable, the
  // migration should backfill before/after from the action/details text.
  stageEvents: [
    { action: "Moved to Contacting", details: "Stage: New → Contacting", at: new Date("2026-12-07T09:57:54.864Z").getTime() },
    { action: "Moved to Booked", details: "Stage: Contacting → Booked", at: new Date("2026-12-07T09:10:08.428Z").getTime() },
    { action: "Moved to Contacting", details: "Stage: New → Contacting", at: new Date("2026-12-07T09:10:05.905Z").getTime() },
  ],
};

// ---------------------------------------------------------------------------
// The demo design — the SINGLE source of truth. buildDesign(now) computes
// every demo date from the run day; the seeder inserts these rows and
// demoExpectations() classifies these same rows, so the two can never drift.
// Person/company keys are the backup names; the seeder resolves them to ids.
// ---------------------------------------------------------------------------
const PEOPLE = {
  rakibul: { name: "Rakibul Islam", company: "US-Bangla Airlines" },
  nishat: { name: "Nishat Sultana Marha", company: "ReachSavvy Solutions Limited" },
  nahid: { name: "Nahid Bhai", company: "Strativ AB" },
};

const REQUISITIONS = {
  usBangla: { company: "US-Bangla Airlines", role: "Software Team" },
  reachSavvy: {
    company: "ReachSavvy Solutions Limited",
    role: "Junior Executive, Software Development",
  },
  strativ: { company: "Strativ AB", role: "Full Stack Magento Developer" },
  zeroSoft: { company: "ZeroSoft", role: "Junior Developers" },
  csi: { company: "CSI Smart Tech", role: "Full Stack Developer Intern" },
};

export function buildDesign(now = new Date()) {
  const todayStart = dhakaDayStart(now);
  const f = dhakaFields(now);
  const weekStart = todayStart - f.weekday * DAY_MS; // Sunday
  const lastWeekStart = weekStart - 7 * DAY_MS;
  const monthStart = Date.UTC(f.year, f.month - 1, 1) - DHAKA_OFFSET_MS;
  const at = (dayStart, hh, mm = 0) => dhakaAt(dayStart, hh, mm).getTime();
  const day = (offset) => todayStart + offset * DAY_MS;

  // --- Touchpoints ---------------------------------------------------------
  // Each entry: direction, outcome, channel (type), replyStatus, person,
  // requisition (for the link), day-start + time, notes/nextStep.
  const touchpoints = [
    // Today (3)
    { direction: "Outbound", outcome: "Connected", type: "Phone Call", replyStatus: "Replied",
      person: "rakibul", requisition: "usBangla", at: at(day(0), 9, 30),
      notes: "[DEMO] Spoke with Rakibul — the software team is hiring, asked us to send CVs.",
      nextStep: "[DEMO] Send shortlisted CVs by email." },
    { direction: "Outbound", outcome: "Interested", type: "WhatsApp", replyStatus: "Replied",
      person: "nishat", requisition: "reachSavvy", at: at(day(0), 11, 0),
      notes: "[DEMO] Nishat is interested — wants junior profiles for the software role.",
      nextStep: "[DEMO] Share 2-3 CVs on WhatsApp tomorrow.",
      nextFollowUpAt: at(day(1), 11, 0) },
    { direction: "Outbound", outcome: "No answer", type: "Phone Call", replyStatus: "No reply yet",
      person: "nahid", requisition: "strativ", at: at(day(0), 15, 0),
      notes: "[DEMO] Called Nahid — no answer, left a voicemail.",
      nextStep: "[DEMO] Retry the call in 2 days." },
    // Yesterday (2)
    { direction: "Outbound", outcome: "Meeting booked", type: "Email", replyStatus: "Replied",
      person: "rakibul", requisition: "usBangla", at: at(day(-1), 10, 0),
      notes: "[DEMO] Emailed Rakibul — meeting booked to discuss the software team hiring plan.",
      nextStep: "[DEMO] Hold the meeting and confirm headcount." },
    { direction: "Inbound", outcome: "Asked to send CVs", type: "Email", replyStatus: "Replied",
      person: "nishat", requisition: "reachSavvy", at: at(day(-1), 14, 30),
      notes: "[DEMO] Nishat wrote back asking us to send CVs for the junior executive role.",
      nextStep: "[DEMO] Send CVs by email." },
    // Rest of this week — Sunday (2)
    { direction: "Outbound", outcome: "Connected", type: "LinkedIn", replyStatus: "Replied",
      person: "nahid", requisition: "strativ", at: at(weekStart, 10, 0),
      notes: "[DEMO] Connected with Nahid on LinkedIn — Strativ is hiring Magento developers.",
      nextStep: "[DEMO] Follow up on WhatsApp with role details." },
    { direction: "Outbound", outcome: "Not hiring", type: "Phone Call", replyStatus: "Replied",
      person: "rakibul", requisition: "usBangla", at: at(weekStart, 13, 0),
      notes: "[DEMO] Rakibul said the team is not hiring for this role right now.",
      nextStep: "[DEMO] Check back next month." },
    // Last week (4)
    { direction: "Outbound", outcome: "Connected", type: "WhatsApp", replyStatus: "Replied",
      person: "rakibul", requisition: "usBangla", at: at(lastWeekStart + 6 * DAY_MS, 10, 0),
      notes: "[DEMO] WhatsApp chat with Rakibul — confirmed the software team opening is live.",
      nextStep: "[DEMO] Keep the conversation warm." },
    { direction: "Outbound", outcome: "Interested", type: "Phone Call", replyStatus: "Replied",
      person: "nishat", requisition: "reachSavvy", at: at(lastWeekStart + 5 * DAY_MS, 11, 0),
      notes: "[DEMO] Nishat is interested in junior software profiles.",
      nextStep: "[DEMO] Send CVs on WhatsApp." },
    { direction: "Outbound", outcome: "No answer", type: "Email", replyStatus: "No reply yet",
      person: "nahid", requisition: "strativ", at: at(lastWeekStart + 4 * DAY_MS, 15, 0),
      notes: "[DEMO] Emailed Nahid — no reply yet.",
      nextStep: "[DEMO] Call instead." },
    { direction: "Inbound", outcome: "Connected", type: "LinkedIn", replyStatus: "Replied",
      person: "rakibul", requisition: "usBangla", at: at(lastWeekStart + 3 * DAY_MS, 10, 30),
      notes: "[DEMO] Rakibul messaged on LinkedIn asking about candidate availability.",
      nextStep: "[DEMO] Reply with the shortlist." },
    // Earlier this month — 2nd/3rd of the month (2). NOTE: on a run in the
    // first week of a month these dates can fall inside last-week; the
    // classifier below sorts them by actual date, so expectations stay exact.
    { direction: "Outbound", outcome: "Connected", type: "Phone Call", replyStatus: "Replied",
      person: "nishat", requisition: "reachSavvy", at: at(monthStart + 2 * DAY_MS, 9, 30),
      notes: "[DEMO] Early-month call with Nishat — role still open.",
      nextStep: "[DEMO] Send updated CVs." },
    { direction: "Outbound", outcome: "Meeting booked", type: "WhatsApp", replyStatus: "Replied",
      person: "nahid", requisition: "strativ", at: at(monthStart + 1 * DAY_MS, 11, 0),
      notes: "[DEMO] Booked a WhatsApp call with Nahid to discuss the Magento role.",
      nextStep: "[DEMO] Hold the call and confirm requirements." },
    // Older — 20 and 30 days ago (2). The D-30 one is the formula-injection
    // test: notes literally start with "=2+2"; it belongs to "Demo Person"
    // (a clearly fake contact at ZeroSoft) so it is identifiable as demo.
    { direction: "Outbound", outcome: "Connected", type: "Phone Call", replyStatus: "Replied",
      person: "nahid", requisition: "strativ", at: at(day(-20), 10, 0),
      notes: "[DEMO] Older call with Nahid — first intro about Strativ hiring.",
      nextStep: "[DEMO] None — superseded by later contact." },
    { direction: "Outbound", outcome: "No answer", type: "Phone Call", replyStatus: "No reply yet",
      person: "demoPerson", requisition: "zeroSoft", at: at(day(-30), 11, 0),
      notes: "=2+2 demo formula test",
      nextStep: "[DEMO] None — formula-injection test record, do not contact." },
  ];

  // --- Stage movements -----------------------------------------------------
  // requisition key, before -> after, date. The seeder writes the Activity
  // event AND sets the requisition's status/stageUpdatedAt to match.
  const stageMovements = [
    { requisition: "zeroSoft", before: "New", after: "Contacting", at: at(day(-2), 10, 0) },
    { requisition: "strativ", before: "Contacting", after: "Booked", at: at(day(-5), 11, 0) },
    { requisition: "csi", before: "New", after: "Contacting", at: at(day(-10), 10, 0) },
    { requisition: "csi", before: "Contacting", after: "Booked", at: at(day(-8), 11, 0) },
  ];

  // --- Candidates + submissions --------------------------------------------
  const candidates = [
    { key: "A", name: "Demo Candidate A", role: "Frontend Developer",
      skills: ["JavaScript", "React", "Node.js"], experienceYears: 2,
      email: "demo.candidate.a@example.invalid", phone: "+880 1000-000001",
      status: "Shortlisted", requisition: "zeroSoft" },
    { key: "B", name: "Demo Candidate B", role: "Backend Developer",
      skills: ["Python", "Django", "PostgreSQL"], experienceYears: 3,
      email: "demo.candidate.b@example.invalid", phone: "+880 1000-000002",
      status: "Sent as Referral", requisition: "strativ" },
    { key: "C", name: "Demo Candidate C", role: "Full Stack Developer",
      skills: ["Java", "Spring Boot", "React"], experienceYears: 2,
      email: "demo.candidate.c@example.invalid", phone: "+880 1000-000003",
      status: "Sent as Referral", requisition: "usBangla" },
    { key: "D", name: "Demo Candidate D", role: "Full Stack Developer",
      skills: ["JavaScript", "Next.js", "TypeScript"], experienceYears: 4,
      email: "demo.candidate.d@example.invalid", phone: "+880 1000-000004",
      status: "Placed", requisition: "reachSavvy" },
  ];
  const submissions = [
    { candidate: "A", requisition: "zeroSoft", status: "Shortlisted", matchScore: 82,
      referredAt: null, interviewEvents: [], hireDate: null,
      notes: "[DEMO] Shortlisted for the ZeroSoft junior developer role; CV not sent yet.",
      createdAt: at(day(-4), 10, 0) },
    { candidate: "B", requisition: "strativ", status: "CV Sent", matchScore: 88,
      referredAt: at(day(-2), 12, 0), interviewEvents: [], hireDate: null,
      notes: "[DEMO] CV sent to Strativ for the Magento developer role.",
      createdAt: at(day(-2), 12, 0) },
    { candidate: "C", requisition: "usBangla", status: "Interview", matchScore: 91,
      referredAt: at(day(-6), 12, 0),
      interviewEvents: [{ date: new Date(at(day(-1), 15, 0)), round: "Technical Round 1", result: "Pending" }],
      hireDate: null,
      notes: "[DEMO] In interview for the US-Bangla Airlines software team role.",
      createdAt: at(day(-6), 12, 0) },
    { candidate: "D", requisition: "reachSavvy", status: "Hired", matchScore: 95,
      referredAt: at(day(-12), 12, 0), interviewEvents: [],
      hireDate: at(day(-5), 12, 0),
      notes: "[DEMO] Hired by ReachSavvy for the junior executive software role.",
      createdAt: at(day(-12), 12, 0) },
  ];

  // --- Tasks ---------------------------------------------------------------
  const tasks = [
    { title: "[DEMO] Follow up with Rakibul Islam (US-Bangla Airlines)",
      description: "[DEMO] Call Rakibul about the software team shortlist.",
      priority: "High", dueAt: at(day(0), 17, 0), status: "Open", completedAt: null,
      relatedType: "person", relatedPerson: "rakibul", createdAt: at(day(-1), 10, 0) },
    { title: "[DEMO] Follow up with Nahid Bhai (Strativ AB) — overdue",
      description: "[DEMO] Nahid did not answer; retry the call and send a WhatsApp message.",
      priority: "Medium", dueAt: at(day(-3), 17, 0), status: "Open", completedAt: null,
      relatedType: "person", relatedPerson: "nahid", createdAt: at(day(-4), 10, 0) },
    { title: "[DEMO] Send CVs to Nishat Sultana Marha (ReachSavvy)",
      description: "[DEMO] Nishat asked for CVs for the junior executive role.",
      priority: "High", dueAt: at(day(-1), 12, 0), status: "Done",
      completedAt: at(day(-1), 16, 0),
      relatedType: "person", relatedPerson: "nishat", createdAt: at(day(-2), 10, 0) },
    { title: "[DEMO] Prepare partnered-companies list",
      description: "[DEMO] Draft the list of companies that became partners via booking.",
      priority: "Low", dueAt: at(day(10), 17, 0), status: "Open", completedAt: null,
      relatedType: "general", relatedPerson: null, createdAt: at(day(0), 9, 0) },
  ];

  // --- New demo requisitions ----------------------------------------------
  const newRequisitions = [
    { company: "Strativ AB", role: "[DEMO] Junior Developer", source: "LinkedIn",
      collectedAt: at(day(0), 9, 0) },
    { company: "US-Bangla Airlines", role: "[DEMO] Support Engineer", source: "Facebook",
      collectedAt: at(day(-9), 10, 0) },
  ];

  return {
    now,
    periods: dhakaPeriods(now),
    people: PEOPLE,
    requisitions: REQUISITIONS,
    touchpoints,
    stageMovements,
    candidates,
    submissions,
    tasks,
    newRequisitions,
    baseline: BASELINE,
  };
}

// ---------------------------------------------------------------------------
// demoExpectations(now) — EXACT expected KPI numbers for the standard
// periods, computed from the design above (never by querying the DB).
// Returns TOTALS (demo + Phase 0 baseline) because a report query against
// the seeded staging DB sees both. Period keys are camelCase:
// today, yesterday, thisWeek, lastWeek, thisMonth.
// ---------------------------------------------------------------------------
export function demoExpectations(now = new Date()) {
  const design = buildDesign(now);
  const periods = design.periods;
  const periodNames = ["today", "yesterday", "thisWeek", "lastWeek", "thisMonth"];

  // All touchpoint-like rows the reports will see: 15 demo + 1 baseline.
  const allTouchpoints = [
    ...design.touchpoints.map((t) => ({
      at: t.at,
      direction: t.direction,
      outcome: t.outcome,
      personKey: t.person === "demoPerson" ? "Demo Person" : PEOPLE[t.person].name,
      companyKey:
        t.person === "demoPerson" ? "ZeroSoft" : PEOPLE[t.person].company,
    })),
    {
      at: design.baseline.touchpoint.at,
      direction: design.baseline.touchpoint.direction,
      outcome: design.baseline.touchpoint.outcome,
      personKey: design.baseline.touchpoint.personKey,
      companyKey: design.baseline.touchpoint.companyKey,
    },
  ];

  // All requisition-collection rows: 2 demo + 12 baseline (all 2026-12-03).
  const allCollections = [
    ...design.newRequisitions.map((r) => r.collectedAt),
    ...Array.from({ length: design.baseline.requisitionsCollectedCount }, () =>
      design.baseline.requisitionsCollectedAt,
    ),
  ];

  // All stage-change rows: 4 demo + 3 baseline (after-stage derived via
  // stageAfterOfEvent — baseline docs have no after field, see BASELINE).
  const allStageEvents = [
    ...design.stageMovements.map((s) => ({ after: s.after, at: s.at })),
    ...design.baseline.stageEvents.map((e) => ({ after: stageAfterOfEvent(e), at: e.at })),
  ];

  // All referral rows.
  const allSubmissions = design.submissions.map((s) => ({
    candidateKey: s.candidate,
    status: s.status,
    createdAt: s.createdAt,
    referredAt: s.referredAt,
    hireDate: s.hireDate,
    interviewDates: s.interviewEvents.map((e) => new Date(e.date).getTime()),
  }));

  const result = {};
  for (const name of periodNames) {
    const p = periods[name];

    const tps = allTouchpoints.filter((t) => inPeriod(t.at, p));
    const stage = {};
    for (const e of allStageEvents.filter((e) => inPeriod(e.at, p))) {
      stage[e.after] = (stage[e.after] ?? 0) + 1;
    }
    const referred = allSubmissions.filter(
      (s) => s.referredAt !== null && inPeriod(s.referredAt, p),
    );
    const openTasks = design.tasks.filter((t) => t.status !== "Done");
    const doneTasks = design.tasks.filter((t) => t.status === "Done");

    result[name] = {
      // Attempts: Outbound OR missing direction (legacy) — the frozen
      // Reports rule. The 1 baseline touchpoint (Dec 6, no direction)
      // therefore counts as an attempt in this-week / this-month.
      outreachAttempts: tps.filter((t) => t.direction === "Outbound" || t.direction == null).length,
      meaningfulConversations: tps.filter((t) =>
        MEANINGFUL_OUTCOMES.includes(t.outcome),
      ).length,
      uniquePeopleContacted: new Set(tps.map((t) => t.personKey)).size,
      uniqueCompaniesContacted: new Set(tps.map((t) => t.companyKey)).size,
      requisitionsCollected: allCollections.filter((at) => inPeriod(at, p)).length,
      stageMovementsByStage: stage,
      referralsSent: referred.length,
      // Resumes shortlisted: submissions created in the period that
      // reached at least Shortlisted.
      shortlisted: allSubmissions.filter(
        (s) =>
          ["Shortlisted", "CV Sent", "Interview", "Offer", "Hired"].includes(s.status) &&
          inPeriod(s.createdAt, p),
      ).length,
      distinctCandidatesReferred: new Set(referred.map((s) => s.candidateKey)).size,
      interviews: allSubmissions.reduce(
        (n, s) => n + s.interviewDates.filter((d) => inPeriod(d, p)).length,
        0,
      ),
      hires: allSubmissions.filter(
        (s) => s.hireDate !== null && inPeriod(s.hireDate, p),
      ).length,
      followUpsDue: openTasks.filter((t) => inPeriod(t.dueAt, p)).length,
      followUpsOverdue: openTasks.filter((t) => t.dueAt < p.start.getTime()).length,
      followUpsCompleted: doneTasks.filter(
        (t) => t.completedAt !== null && inPeriod(t.completedAt, p),
      ).length,
    };
  }
  return result;
}

// ---------------------------------------------------------------------------
// Seeding. Native-driver inserts (same style as staging-db.mjs) so every
// field — including `direction`, which is not yet in the Mongoose Touchpoint
// schema — is stored exactly as designed. Enum values are asserted before
// insert so a typo fails loudly instead of seeding bad data.
// ---------------------------------------------------------------------------
function assertEnum(value, list, label) {
  if (!list.includes(value)) {
    throw new Error(`[DEMO seed] Invalid ${label}: ${JSON.stringify(value)} (expected one of ${list.join(", ")})`);
  }
}

async function mustFindOne(db, collection, query, label) {
  const doc = await db.collection(collection).findOne(query);
  if (!doc) {
    throw new Error(
      `[DEMO seed] Required backup record not found: ${label} ` +
        `(query ${JSON.stringify(query)} in "${collection}"). ` +
        `Run seedBackup + migrate-phase1 --apply first.`,
    );
  }
  return doc;
}

/** Delete every previously inserted demo document. Never touches backup docs. */
async function cleanupDemoDocs(db) {
  const deleted = {};

  // Resolve demo-owned ids FIRST (children reference them).
  const demoCandidates = await db
    .collection("candidates")
    .find({ name: { $regex: "^Demo Candidate" } })
    .project({ _id: 1 })
    .toArray();
  const demoCandidateIds = demoCandidates.map((c) => c._id);
  const demoPeople = await db
    .collection("people")
    .find({ name: "Demo Person" })
    .project({ _id: 1 })
    .toArray();
  const demoPersonIds = demoPeople.map((p) => p._id);

  // Touchpoints: [DEMO]-prefixed notes, the "=2+2" formula test, or any note
  // on a demo person.
  deleted.touchpoints = (
    await db.collection("touchpoints").deleteMany({
      $or: [
        { notes: { $regex: "^\\[DEMO\\] " } },
        { notes: { $regex: "^=2\\+2" } },
        { personId: { $in: demoPersonIds } },
      ],
    })
  ).deletedCount;

  // Tasks: Task has no notes/summary field — title and description carry it.
  deleted.tasks = (
    await db.collection("tasks").deleteMany({
      $or: [
        { title: { $regex: "^\\[DEMO\\] " } },
        { description: { $regex: "^\\[DEMO\\] " } },
      ],
    })
  ).deletedCount;

  // Submissions linked to demo candidates (or [DEMO]-noted, belt & braces).
  deleted.candidatesubmissions = (
    await db.collection("candidatesubmissions").deleteMany({
      $or: [
        { candidateId: { $in: demoCandidateIds } },
        { notes: { $regex: "^\\[DEMO\\] " } },
      ],
    })
  ).deletedCount;

  // Candidates + the demo person.
  deleted.candidates = (
    await db.collection("candidates").deleteMany({ name: { $regex: "^Demo Candidate" } })
  ).deletedCount;
  deleted.people = (
    await db.collection("people").deleteMany({ name: "Demo Person" })
  ).deletedCount;

  // Demo requisitions (role-prefixed).
  deleted.requisitions = (
    await db.collection("requisitions").deleteMany({ role: { $regex: "^\\[DEMO\\] " } })
  ).deletedCount;

  // Demo Activity events (metadata.demo === true, or [DEMO] action/details).
  deleted.activities = (
    await db.collection("activities").deleteMany({
      $or: [
        { "metadata.demo": true },
        { action: { $regex: "^\\[DEMO\\] " } },
        { details: { $regex: "^\\[DEMO\\] " } },
      ],
    })
  ).deletedCount;

  return deleted;
}

async function seedDemoData(uri, now = new Date()) {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const design = buildDesign(now);

  // --- Resolve backup lookups by NAME (never hardcode ObjectIds) ----------
  const companyByName = {};
  for (const name of ["Strativ AB", "ReachSavvy Solutions Limited", "US-Bangla Airlines", "ZeroSoft", "CSI Smart Tech"]) {
    companyByName[name] = await mustFindOne(db, "companies", { name }, `company "${name}"`);
  }
  const personByKey = {};
  for (const [key, p] of Object.entries(PEOPLE)) {
    personByKey[key] = await mustFindOne(db, "people", { name: p.name }, `person "${p.name}"`);
  }
  const reqByKey = {};
  for (const [key, r] of Object.entries(REQUISITIONS)) {
    reqByKey[key] = await mustFindOne(
      db,
      "requisitions",
      { company: r.company, role: r.role },
      `requisition "${r.company} — ${r.role}"`,
    );
  }

  // --- Cleanup (idempotency) ----------------------------------------------
  const deleted = await cleanupDemoDocs(db);

  // --- Demo Person (owner of the formula-test touchpoint) ------------------
  const demoPersonId = new mongoose.Types.ObjectId();
  const demoPerson = {
    _id: demoPersonId,
    name: "Demo Person",
    role: "[DEMO] HR Manager",
    company: "ZeroSoft",
    companyId: companyByName["ZeroSoft"]._id,
    email: "demo.person@example.invalid",
    phone: "+880 1000-000099",
    whatsapp: "+880 1000-000099",
    linkedin: "",
    connectionStatus: "Connecting",
    preferredChannel: "Phone Call",
    notes: "[DEMO] Fake staging-only contact for the CSV formula-injection test. Never a real person.",
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.collection("people").insertOne(demoPerson);

  // --- Touchpoints (15) ----------------------------------------------------
  const touchpointDocs = design.touchpoints.map((t) => {
    assertEnum(t.type, TOUCHPOINT_TYPES, "touchpoint type");
    assertEnum(t.outcome, TOUCHPOINT_OUTCOMES, "touchpoint outcome");
    assertEnum(t.replyStatus, REPLY_STATUSES, "touchpoint replyStatus");
    const personId =
      t.person === "demoPerson" ? demoPersonId : personByKey[t.person]._id;
    const person = t.person === "demoPerson" ? demoPerson : personByKey[t.person];
    const req = reqByKey[t.requisition];
    return {
      _id: new mongoose.Types.ObjectId(),
      requisitionId: req._id,
      personId,
      companyId: person.companyId ?? companyByName[person.company]._id,
      type: t.type,
      // `direction` is NOT in the Mongoose Touchpoint schema yet — stored as
      // a plain field via the native driver (see header note 3).
      direction: t.direction,
      date: new Date(t.at),
      occurredAt: new Date(t.at),
      notes: t.notes,
      outcome: t.outcome,
      nextStep: t.nextStep,
      replyStatus: t.replyStatus,
      ...(t.nextFollowUpAt ? { nextFollowUpDate: new Date(t.nextFollowUpAt) } : {}),
      archivedAt: null,
      createdAt: new Date(t.at),
      updatedAt: new Date(t.at),
    };
  });
  await db.collection("touchpoints").insertMany(touchpointDocs);

  // --- Demo requisitions (2) ----------------------------------------------
  const newReqDocs = design.newRequisitions.map((r) => ({
    _id: new mongoose.Types.ObjectId(),
    company: r.company,
    companyId: companyByName[r.company]._id,
    role: r.role,
    source: r.source,
    headcount: 1,
    skills: [],
    priority: "Medium",
    receivedDate: new Date(r.collectedAt),
    collectedAt: new Date(r.collectedAt),
    status: "New",
    notes: "[DEMO] Fake staging-only requisition for Reports-phase testing.",
    tags: [],
    relatedPersonIds: [],
    stageUpdatedAt: new Date(r.collectedAt),
    archivedAt: null,
    createdAt: new Date(r.collectedAt),
    updatedAt: new Date(r.collectedAt),
  }));
  await db.collection("requisitions").insertMany(newReqDocs);

  // --- Candidates (4) + submissions (4) ------------------------------------
  const candidateIdByKey = {};
  const candidateDocs = design.candidates.map((c) => {
    const _id = new mongoose.Types.ObjectId();
    candidateIdByKey[c.key] = _id;
    return {
      _id,
      name: c.name,
      role: c.role,
      skills: c.skills,
      experienceYears: c.experienceYears,
      phone: c.phone,
      email: c.email,
      status: c.status,
      requisitionId: reqByKey[c.requisition]._id,
      archivedAt: null,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    };
  });
  await db.collection("candidates").insertMany(candidateDocs);

  const submissionDocs = design.submissions.map((s) => {
    assertEnum(s.status, SUBMISSION_STATUSES, "submission status");
    return {
      _id: new mongoose.Types.ObjectId(),
      candidateId: candidateIdByKey[s.candidate],
      requisitionId: reqByKey[s.requisition]._id,
      status: s.status,
      matchScore: s.matchScore,
      matchMethod: "demo-manual",
      matchRationale: "[DEMO] Manually assigned demo match score for Reports-phase testing.",
      ...(s.referredAt !== null ? { referredAt: new Date(s.referredAt) } : {}),
      interviewEvents: s.interviewEvents,
      ...(s.hireDate !== null ? { hireDate: new Date(s.hireDate) } : {}),
      notes: s.notes,
      archivedAt: null,
      createdAt: new Date(s.createdAt),
      updatedAt: new Date(s.createdAt),
    };
  });
  await db.collection("candidatesubmissions").insertMany(submissionDocs);

  // --- Tasks (4) ------------------------------------------------------------
  // Native insert bypasses the Task pre-save hook, so done/status/
  // completedAt are set consistently here by hand.
  const taskDocs = design.tasks.map((t) => ({
    _id: new mongoose.Types.ObjectId(),
    title: t.title,
    description: t.description,
    priority: t.priority,
    dueDate: new Date(t.dueAt),
    done: t.status === "Done",
    status: t.status,
    ...(t.completedAt !== null ? { completedAt: new Date(t.completedAt) } : {}),
    relatedType: t.relatedType,
    ...(t.relatedPerson ? { relatedId: personByKey[t.relatedPerson]._id } : {}),
    ...(t.relatedPerson
      ? { relatedLabel: personByKey[t.relatedPerson].name }
      : { relatedLabel: "[DEMO] Reports-phase test task" }),
    archivedAt: null,
    createdAt: new Date(t.createdAt),
    updatedAt: new Date(t.completedAt ?? t.createdAt),
  }));
  await db.collection("tasks").insertMany(taskDocs);

  // --- Stage movements: Activity events + matching requisition updates -----
  const activityDocs = design.stageMovements.map((s) => {
    assertEnum(s.before, REQUISITION_STAGES, "stage before");
    assertEnum(s.after, REQUISITION_STAGES, "stage after");
    const req = reqByKey[s.requisition];
    const company = companyByName[req.company];
    const action = `[DEMO] Moved to ${s.after}`;
    return {
      _id: new mongoose.Types.ObjectId(),
      action,
      eventType: "requisition.stage_changed",
      entityType: "requisition",
      entityId: req._id,
      entityLabel: `${req.company} — ${req.role}`,
      relatedIds: { companyId: company._id, requisitionId: req._id },
      actorName: "Demo",
      occurredAt: new Date(s.at),
      before: { status: s.before },
      after: { status: s.after },
      details: `[DEMO] Stage: ${s.before} → ${s.after} (demo stage movement)`,
      metadata: { demo: true },
      createdAt: new Date(s.at),
      updatedAt: new Date(s.at),
    };
  });
  await db.collection("activities").insertMany(activityDocs);

  // Final requisition state must match the LAST event for each requisition.
  const finalStageByReq = new Map();
  for (const s of design.stageMovements) {
    finalStageByReq.set(s.requisition, s); // later entries overwrite
  }
  for (const [key, last] of finalStageByReq) {
    await db.collection("requisitions").updateOne(
      { _id: reqByKey[key]._id },
      {
        $set: {
          status: last.after,
          stageUpdatedAt: new Date(last.at),
          updatedAt: new Date(last.at),
        },
      },
    );
  }

  const inserted = {
    people: 1,
    touchpoints: touchpointDocs.length,
    requisitions: newReqDocs.length,
    candidates: candidateDocs.length,
    candidatesubmissions: submissionDocs.length,
    tasks: taskDocs.length,
    activities: activityDocs.length,
  };
  const totals = {};
  for (const coll of [
    "requisitions",
    "people",
    "touchpoints",
    "candidates",
    "candidatesubmissions",
    "tasks",
    "activities",
    "companies",
  ]) {
    totals[coll] = await db.collection(coll).countDocuments();
  }
  return { deleted, inserted, totals, expectations: demoExpectations(now) };
}

// ---------------------------------------------------------------------------
// CLI entry point. Guarded so importing this module (e.g. for
// demoExpectations) does not seed anything.
// ---------------------------------------------------------------------------
async function main() {
  const URI = process.env.MONGODB_URI;
  if (!URI) {
    console.error(
      "MONGODB_URI is required. Refusing to run without an explicit target.",
    );
    process.exit(2);
  }
  if (/mongodb\.net/i.test(URI)) {
    console.error(
      "Refusing to run against an Atlas (mongodb.net) URI — staging demo data " +
        "goes to an in-memory MongoDB only.",
    );
    process.exit(2);
  }
  const now = new Date();
  console.log("Demo seed — Reports phase (staging only, in-memory MongoDB)");
  console.log(`Target: ${URI.replace(/\/\/[^@]*@/, "//***@")}`);
  console.log(`Run day (today, Dhaka): ${now.toISOString()}`);
  try {
    const { deleted, inserted, totals, expectations } = await seedDemoData(URI, now);
    console.log("--- deleted (previous demo docs) ---");
    for (const [k, v] of Object.entries(deleted)) console.log(`${k}: ${v}`);
    console.log("--- inserted (fresh demo docs) ---");
    for (const [k, v] of Object.entries(inserted)) console.log(`${k}: ${v}`);
    console.log("--- totals after seeding ---");
    for (const [k, v] of Object.entries(totals)) console.log(`${k}: ${v}`);
    console.log("--- demoExpectations (totals incl. baseline) ---");
    console.log(JSON.stringify(expectations, null, 2));
    console.log("Demo seed complete.");
  } catch (e) {
    console.error("Demo seed failed:", e?.message ?? e);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
