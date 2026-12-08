/**
 * Report metrics — computed over Mongoose models with lean queries and
 * aggregations. Counting is done in MongoDB (countDocuments / aggregate /
 * distinct); collections are never loaded into memory to be counted.
 *
 * FROZEN metric definitions (see the Reports phase contract):
 * - outreachAttempts: touchpoints in the period whose direction is
 *   "Outbound" OR missing. Legacy touchpoints predate the direction
 *   field, so a missing direction counts as an attempt, NOT as inbound.
 *   (Direction is an optional Touchpoint field; docs without it are
 *   legacy.) Inbound touchpoints are excluded.
 * - meaningfulConversations: touchpoints in the period whose outcome,
 *   after trim + lowercase, is "connected", "interested",
 *   "asked to send cvs" or "meeting booked". "No answer", "Not hiring",
 *   "Other" and "" do NOT count. No direction condition.
 * - uniquePeopleContacted: distinct personId among touchpoints in the
 *   period (personId present only).
 * - uniqueCompaniesContacted: distinct company resolved per touchpoint
 *   as touchpoint.companyId ?? person.companyId ?? requisition.companyId.
 * - requisitionsCollected: requisitions with collectedAt (fallback
 *   createdAt) in the period.
 * - stageMovements: Activity events "requisition.stage_changed" in the
 *   period, grouped by the stage ENTERED (see stageEnteredByEvent) —
 *   never current-stage counts. Legacy events migrated from the old
 *   free-text log have no after.status; their stage is parsed from the
 *   "Moved to <Stage>" action text (or the "Stage: A → B" details) so
 *   pre-Phase-1 history is not silently dropped.
 * - shortlisted: CandidateSubmissions created in the period whose status
 *   is at least Shortlisted (Shortlisted / CV Sent / Interview / Offer /
 *   Hired). createdAt is the date proxy — there is no separate
 *   shortlistedAt field (Phase 2 may add one).
 * - referralsSent / distinctCandidatesReferred /
 *   distinctRequisitionsReferred: CandidateSubmissions with referredAt
 *   in the period.
 * - interviews: CandidateSubmission.interviewEvents[] entries with date
 *   in the period (entries, not submissions). offers: submissions with
 *   offerDate in the period. hires: submissions with hireDate in the
 *   period.
 * - followUpsDue: Tasks not Done with dueDate in [from, to].
 *   followUpsOverdue: Tasks not Done with dueDate < from (overdue as of
 *   the START of the period — a task due before the period is overdue
 *   for the whole period, even if it is later completed).
 *   followUpsCompleted: Tasks with completedAt in the period.
 * - waitingForReply: touchpoints in the period with replyStatus
 *   "Waiting for reply".
 * - Cohort conversion: computed ONLY for the requisitions collected in
 *   the selected period (the cohort). booked/referred/placed count how
 *   many of THAT cohort have a stage_changed event into that stage at
 *   any time after collection. Percentages are null (not 0) when the
 *   cohort is empty. Never divide unrelated period counts.
 */
import {
  Activity,
  CandidateSubmission,
  Requisition,
  Task,
  Touchpoint,
  REQUISITION_STAGES,
} from "@/lib/models";
import type { ReportCohortConversion, ReportKpis, ReportTrendPoint } from "@/lib/types";
import type { ReportMatches } from "./filters";
import { dhakaDateString, eachDhakaDay, formatDhakaDayShort, type ResolvedPeriod } from "./periods";

/** Outcomes that count as a meaningful conversation (already normalised). */
export const MEANINGFUL_OUTCOMES = ["connected", "interested", "asked to send cvs", "meeting booked"] as const;

export function normalizeOutcome(outcome: string | null | undefined): string {
  return (outcome ?? "").trim().toLowerCase();
}

export function isMeaningfulOutcome(outcome: string | null | undefined): boolean {
  return (MEANINGFUL_OUTCOMES as readonly string[]).includes(normalizeOutcome(outcome));
}

/** Direction filter for outreach attempts: Outbound, or missing (legacy). */
const OUTBOUND_OR_LEGACY = { $in: ["Outbound", null] };

/** Submission statuses that mean the candidate reached at least Shortlisted. */
export const SHORTLISTED_OR_BEYOND = ["Shortlisted", "CV Sent", "Interview", "Offer", "Hired"] as const;

/**
 * The stage a stage_changed event moved a requisition INTO. Prefers the
 * structured after.status; falls back to parsing the legacy free-text
 * action ("Moved to <Stage>") and details ("Stage: A → B") that the
 * Phase 1 migration preserved from the old activity log. Returns null
 * when no stage can be resolved — callers must skip such events, never
 * guess a stage.
 */
export function stageEnteredByEvent(ev: {
  after?: { status?: unknown } | null;
  action?: string;
  details?: string;
}): string | null {
  const after = (ev.after as Record<string, unknown> | undefined)?.status;
  if (typeof after === "string" && (REQUISITION_STAGES as readonly string[]).includes(after)) {
    return after;
  }
  const fromAction = typeof ev.action === "string" ? ev.action.match(/^Moved to (.+)$/) : null;
  if (fromAction) {
    const stage = fromAction[1].trim();
    if ((REQUISITION_STAGES as readonly string[]).includes(stage)) return stage;
  }
  const fromDetails = typeof ev.details === "string" ? ev.details.match(/→\s*(.+)$/) : null;
  if (fromDetails) {
    const stage = fromDetails[1].trim();
    if ((REQUISITION_STAGES as readonly string[]).includes(stage)) return stage;
  }
  return null;
}

function inPeriod(field: string, period: ResolvedPeriod): Record<string, unknown> {
  return { [field]: { $gte: period.from, $lte: period.to } };
}

export async function computeKpis(period: ResolvedPeriod, matches: ReportMatches): Promise<ReportKpis> {
  const tp = matches.touchpoint;
  const [
    outreachAttempts,
    meaningfulConversations,
    peopleIds,
    requisitionsCollected,
    stageEvents,
    referralsSent,
    shortlisted,
    candidateIds,
    requisitionIds,
    interviews,
    offers,
    hires,
    followUpsDue,
    followUpsOverdue,
    followUpsCompleted,
    waitingForReply,
  ] = await Promise.all([
    // Outreach attempts: Outbound or legacy (no direction recorded).
    Touchpoint.countDocuments({ ...tp, direction: OUTBOUND_OR_LEGACY }),
    // Meaningful conversations: outcome-based, any direction.
    Touchpoint.aggregate([
      { $match: tp },
      {
        $group: {
          _id: null,
          count: {
            $sum: {
              $cond: [
                {
                  $in: [
                    { $toLower: { $trim: { input: { $ifNull: ["$outcome", ""] } } } },
                    [...MEANINGFUL_OUTCOMES],
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]).then((rows) => (rows[0] ? (rows[0] as { count: number }).count : 0)),
    Touchpoint.distinct("personId", { ...tp, personId: { $exists: true, $ne: null } }),
    Requisition.countDocuments(matches.requisition),
    // Stage movements: resolved in JS (see stageEnteredByEvent) so legacy
    // events without after.status are counted too. Event volume is small;
    // a $group on "$after.status" would silently drop them.
    Activity.find(matches.activity).select("after action details").lean(),
    CandidateSubmission.countDocuments({ ...matches.submission, ...inPeriod("referredAt", period) }),
    // Resumes shortlisted: submissions created in the period that reached
    // at least Shortlisted.
    CandidateSubmission.countDocuments({
      ...matches.submission,
      ...inPeriod("createdAt", period),
      status: { $in: [...SHORTLISTED_OR_BEYOND] },
    }),
    CandidateSubmission.distinct("candidateId", { ...matches.submission, ...inPeriod("referredAt", period) }),
    CandidateSubmission.distinct("requisitionId", { ...matches.submission, ...inPeriod("referredAt", period) }),
    // Interviews count interviewEvents[] ENTRIES in the period.
    CandidateSubmission.aggregate([
      { $match: matches.submission },
      { $unwind: "$interviewEvents" },
      { $match: inPeriod("interviewEvents.date", period) },
      { $count: "count" },
    ]).then((rows) => (rows[0] ? (rows[0] as { count: number }).count : 0)),
    CandidateSubmission.countDocuments({ ...matches.submission, ...inPeriod("offerDate", period) }),
    CandidateSubmission.countDocuments({ ...matches.submission, ...inPeriod("hireDate", period) }),
    Task.countDocuments({ ...matches.task, status: { $ne: "Done" }, dueDate: { $gte: period.from, $lte: period.to } }),
    Task.countDocuments({ ...matches.task, status: { $ne: "Done" }, dueDate: { $lt: period.from } }),
    Task.countDocuments({ ...matches.task, ...inPeriod("completedAt", period) }),
    Touchpoint.countDocuments({ ...tp, replyStatus: "Waiting for reply" }),
  ]);

  const uniqueCompaniesContacted = await countUniqueCompaniesContacted(period, matches);

  const stageMovements: Record<string, number> = {};
  for (const e of stageEvents as { after?: { status?: unknown } | null; action?: string; details?: string }[]) {
    const stage = stageEnteredByEvent(e);
    if (!stage) continue;
    // Stage filter, applied here in JS (not in the Mongo match): legacy
    // events have no after.status, so a query-side filter would drop them.
    if (matches.stage && stage !== matches.stage) continue;
    stageMovements[stage] = (stageMovements[stage] ?? 0) + 1;
  }
  const stageMovementsTotal = Object.values(stageMovements).reduce((a, b) => a + b, 0);

  return {
    outreachAttempts,
    meaningfulConversations,
    uniquePeopleContacted: peopleIds.length,
    uniqueCompaniesContacted,
    requisitionsCollected,
    stageMovements,
    stageMovementsTotal,
    referralsSent,
    shortlisted,
    distinctCandidatesReferred: candidateIds.length,
    distinctRequisitionsReferred: requisitionIds.length,
    interviews,
    offers,
    hires,
    followUpsDue,
    followUpsOverdue,
    followUpsCompleted,
    waitingForReply,
  };
}

/**
 * Distinct companies contacted in the period, resolving each touchpoint's
 * company as touchpoint.companyId ?? person.companyId ?? requisition.companyId.
 */
export async function countUniqueCompaniesContacted(
  _period: ResolvedPeriod,
  matches: ReportMatches,
): Promise<number> {
  const rows = await Touchpoint.aggregate([
    { $match: matches.touchpoint },
    { $lookup: { from: "people", localField: "personId", foreignField: "_id", as: "_person" } },
    { $lookup: { from: "requisitions", localField: "requisitionId", foreignField: "_id", as: "_req" } },
    {
      $project: {
        companyId: {
          $ifNull: [
            "$companyId",
            { $ifNull: [{ $arrayElemAt: ["$_person.companyId", 0] }, { $arrayElemAt: ["$_req.companyId", 0] }] },
          ],
        },
      },
    },
    { $match: { companyId: { $ne: null } } },
    { $group: { _id: "$companyId" } },
    { $count: "count" },
  ]);
  return rows[0] ? (rows[0] as { count: number }).count : 0;
}

/**
 * Resolve the company ids contacted in the period (same resolution as
 * countUniqueCompaniesContacted) — used by the uniqueCompaniesContacted
 * drill-down so it lists exactly the companies the KPI counted.
 */
export async function resolveContactedCompanyIds(matches: ReportMatches): Promise<string[]> {
  const rows = await Touchpoint.aggregate([
    { $match: matches.touchpoint },
    { $lookup: { from: "people", localField: "personId", foreignField: "_id", as: "_person" } },
    { $lookup: { from: "requisitions", localField: "requisitionId", foreignField: "_id", as: "_req" } },
    {
      $project: {
        companyId: {
          $ifNull: [
            "$companyId",
            { $ifNull: [{ $arrayElemAt: ["$_person.companyId", 0] }, { $arrayElemAt: ["$_req.companyId", 0] }] },
          ],
        },
      },
    },
    { $match: { companyId: { $ne: null } } },
    { $group: { _id: "$companyId" } },
  ]);
  return (rows as { _id: unknown }[]).map((r) => String(r._id));
}

export const COHORT_CONVERSION_LABEL = "Cohort conversion (requisitions collected in this period)";

/**
 * Cohort conversion for the selected period ONLY. Cohort = requisitions
 * collected in the period (the same filtered query as
 * requisitionsCollected). booked/referred/placed count cohort members
 * with a stage_changed event into that stage at any time AFTER the
 * requisition was collected (events are not bounded by the period).
 * All counts/percentages are null — not 0 — when the cohort is empty.
 */
export async function computeCohortConversion(
  period: ResolvedPeriod,
  matches: ReportMatches,
): Promise<ReportCohortConversion> {
  const nulls: ReportCohortConversion = {
    cohortSize: 0,
    booked: null,
    referred: null,
    placed: null,
    bookedPct: null,
    referredPct: null,
    placedPct: null,
    label: COHORT_CONVERSION_LABEL,
  };
  const cohort = await Requisition.find(matches.requisition)
    .select("_id collectedAt createdAt")
    .lean();
  if (cohort.length === 0) return nulls;

  const collectedAt = new Map<string, number>();
  const cohortIds = cohort.map((r) => {
    const id = String(r._id);
    const at = r.collectedAt ?? r.createdAt;
    collectedAt.set(id, at ? new Date(at).getTime() : 0);
    return r._id;
  });

  const events = await Activity.find({
    eventType: "requisition.stage_changed",
    $or: [{ entityId: { $in: cohortIds } }, { "relatedIds.requisitionId": { $in: cohortIds } }],
  })
    .select("occurredAt after action details entityId relatedIds")
    .lean();

  const reached = { Booked: new Set<string>(), Referred: new Set<string>(), Placed: new Set<string>() };
  for (const e of events) {
    // Same legacy fallback as the KPI grouping: migrated events have no
    // after.status, only the "Moved to <Stage>" action text.
    const stage = stageEnteredByEvent(e);
    if (stage !== "Booked" && stage !== "Referred" && stage !== "Placed") continue;
    const reqId =
      (e.relatedIds as { requisitionId?: unknown } | undefined)?.requisitionId ?? e.entityId;
    if (!reqId) continue;
    const id = String(reqId);
    const collected = collectedAt.get(id);
    if (collected === undefined) continue;
    // Only count movement that happened after the requisition was collected.
    if (new Date(e.occurredAt).getTime() < collected) continue;
    reached[stage].add(id);
  }

  const pct = (n: number) => Math.round((n / cohort.length) * 100);
  return {
    cohortSize: cohort.length,
    booked: reached.Booked.size,
    referred: reached.Referred.size,
    placed: reached.Placed.size,
    bookedPct: pct(reached.Booked.size),
    referredPct: pct(reached.Referred.size),
    placedPct: pct(reached.Placed.size),
    label: COHORT_CONVERSION_LABEL,
  };
}

/**
 * One bucket per Dhaka day in the period (1 for today/yesterday, 7 for a
 * week, one per day for months/custom). Bucket dates/labels are Dhaka
 * dates; counts use the same definitions as the KPIs.
 */
export async function buildTrend(period: ResolvedPeriod, matches: ReportMatches): Promise<ReportTrendPoint[]> {
  const days = eachDhakaDay(period.start, period.end);
  const byDate = new Map<string, { outreachAttempts: number; meaningfulConversations: number; requisitionsCollected: number; referralsSent: number }>();
  for (const d of days) {
    const key = `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
    byDate.set(key, { outreachAttempts: 0, meaningfulConversations: 0, requisitionsCollected: 0, referralsSent: 0 });
  }
  const dhakaDay = (field: string | Record<string, unknown>) => ({
    $dateToString: { format: "%Y-%m-%d", date: field, timezone: "Asia/Dhaka" },
  });

  const [tpRows, reqRows, refRows] = await Promise.all([
    Touchpoint.aggregate([
      { $match: matches.touchpoint },
      {
        $group: {
          _id: dhakaDay("$occurredAt"),
          outreachAttempts: {
            // NOTE: in aggregation, a MISSING field does not equal null in
            // $in — so map missing direction to a sentinel first. Legacy
            // touchpoints (no direction) count as attempts, like the
            // countDocuments query in computeKpis does.
            $sum: { $cond: [{ $in: [{ $ifNull: ["$direction", "LEGACY"] }, ["Outbound", "LEGACY"]] }, 1, 0] },
          },
          meaningfulConversations: {
            $sum: {
              $cond: [
                {
                  $in: [
                    { $toLower: { $trim: { input: { $ifNull: ["$outcome", ""] } } } },
                    [...MEANINGFUL_OUTCOMES],
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    Requisition.aggregate([
      { $match: matches.requisition },
      {
        $group: {
          _id: dhakaDay({ $ifNull: ["$collectedAt", "$createdAt"] }),
          count: { $sum: 1 },
        },
      },
    ]),
    CandidateSubmission.aggregate([
      { $match: { ...matches.submission, ...inPeriod("referredAt", period) } },
      { $group: { _id: dhakaDay("$referredAt"), count: { $sum: 1 } } },
    ]),
  ]);

  for (const row of tpRows as { _id: string; outreachAttempts: number; meaningfulConversations: number }[]) {
    const b = byDate.get(row._id);
    if (b) {
      b.outreachAttempts = row.outreachAttempts;
      b.meaningfulConversations = row.meaningfulConversations;
    }
  }
  for (const row of reqRows as { _id: string; count: number }[]) {
    const b = byDate.get(row._id);
    if (b) b.requisitionsCollected = row.count;
  }
  for (const row of refRows as { _id: string; count: number }[]) {
    const b = byDate.get(row._id);
    if (b) b.referralsSent = row.count;
  }

  return days.map((d) => {
    const key = `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
    const b = byDate.get(key)!;
    return {
      date: key,
      label: formatDhakaDayShort(d),
      outreachAttempts: b.outreachAttempts,
      meaningfulConversations: b.meaningfulConversations,
      requisitionsCollected: b.requisitionsCollected,
      referralsSent: b.referralsSent,
    };
  });
}
