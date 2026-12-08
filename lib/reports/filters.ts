/**
 * Report query parsing + the shared filter model.
 *
 * One parser validates every query param (zod); one helper, applyFilters,
 * turns the parsed params into the MongoDB matches every report consumer
 * uses — the JSON endpoint, the CSV export and the Excel export all run
 * the SAME query through it, so an export can never disagree with the
 * on-screen report for the same params.
 *
 * Template → default period (an explicit `period` param wins):
 *   daily → today, weekly → this-week, monthly → this-month,
 *   company → this-month, followup → this-week, custom → custom.
 *
 * Filter scoping rules (documented because they are easy to get wrong):
 * - company/source/stage narrow touchpoints, submissions, tasks and
 *   activities THROUGH their requisition (a touchpoint with no
 *   requisition cannot be attributed to a source or stage), except a
 *   company filter ALSO matches touchpoints linked directly to the
 *   company or to one of its people.
 * - person narrows touchpoints by personId, requisitions by
 *   primary/related person, and tasks by related person. Submissions
 *   have no person link and are not narrowed by it.
 * - outcome matches case-insensitively after trimming, so "interested",
 *   " Interested " and "INTERESTED" are the same filter value.
 * - The requisition period uses collectedAt with a createdAt fallback:
 *   a requisition counts in the period it was COLLECTED, not the period
 *   its record was last edited.
 */
import mongoose from "mongoose";
import { z } from "zod";
import {
  Company,
  Person,
  Requisition,
  REPLY_STATUSES,
  REQUISITION_STAGES,
  SOURCES,
  SUBMISSION_STATUSES,
  TOUCHPOINT_TYPES,
  notArchivedFilter,
} from "@/lib/models";
import { escapeRegex } from "@/lib/http";
import { resolvePeriod, type PeriodKey, type ResolvedPeriod } from "./periods";

export class ReportParamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportParamError";
  }
}

export const REPORT_TEMPLATES = ["daily", "weekly", "monthly", "company", "followup", "custom"] as const;
export type ReportTemplate = (typeof REPORT_TEMPLATES)[number];

const TEMPLATE_DEFAULT_PERIOD: Record<ReportTemplate, PeriodKey> = {
  daily: "today",
  weekly: "this-week",
  monthly: "this-month",
  company: "this-month",
  followup: "this-week",
  custom: "custom",
};

const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const reportQuerySchema = z.object({
  template: z.enum(REPORT_TEMPLATES).optional(),
  period: z.enum(["today", "yesterday", "this-week", "last-week", "this-month", "last-month", "custom"]).optional(),
  from: z.string().regex(DATE_RE, "from must be a YYYY-MM-DD date.").optional(),
  to: z.string().regex(DATE_RE, "to must be a YYYY-MM-DD date.").optional(),
  company: z.string().regex(OBJECT_ID_RE, "company must be a valid id.").optional(),
  person: z.string().regex(OBJECT_ID_RE, "person must be a valid id.").optional(),
  source: z.enum(SOURCES).optional(),
  channel: z.enum(TOUCHPOINT_TYPES).optional(),
  stage: z.enum(REQUISITION_STAGES).optional(),
  outcome: z.string().trim().min(1, "outcome must not be empty.").max(200).optional(),
  replyStatus: z.enum(REPLY_STATUSES).optional(),
  priority: z.enum(["Low", "Medium", "High"]).optional(),
  submissionStatus: z.enum(SUBMISSION_STATUSES).optional(),
  drilldown: z.string().trim().min(1).max(100).optional(),
  format: z.enum(["csv", "xlsx"]).optional(),
  page: z.string().regex(/^\d+$/, "page must be a positive whole number.").optional(),
  limit: z.string().regex(/^\d+$/, "limit must be a positive whole number.").optional(),
});

export interface ParsedFilters {
  company?: mongoose.Types.ObjectId;
  person?: mongoose.Types.ObjectId;
  source?: string;
  channel?: string;
  stage?: string;
  outcome?: string;
  replyStatus?: string;
  priority?: string;
  submissionStatus?: string;
}

export interface ParsedReportParams {
  template: ReportTemplate;
  period: ResolvedPeriod;
  /** Active filters, with ids as ObjectIds ready for Mongo queries. */
  filters: ParsedFilters;
  /** Active filters echoed back to the client (string values only). */
  filterEcho: Record<string, string>;
  page: number;
  limit: number;
  drilldown?: string;
  format?: "csv" | "xlsx";
}

/**
 * Parse + validate the report query string. Throws ReportParamError with
 * a clear message on any unknown/invalid value. `now` is injectable so
 * tests can pin the clock.
 */
export function parseReportParams(searchParams: URLSearchParams, now: Date = new Date()): ParsedReportParams {
  // Empty values (?source=) count as absent, not as an invalid value.
  const raw: Record<string, string> = {};
  for (const [k, v] of searchParams.entries()) {
    if (v !== "") raw[k] = v;
  }
  const parsed = reportQuerySchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join(".") || "query"}: ${i.message}`)
      .join("; ");
    throw new ReportParamError(`Invalid report parameters — ${detail}`);
  }
  const q = parsed.data;

  const template: ReportTemplate = q.template ?? "daily";
  const periodKey: PeriodKey = q.period ?? TEMPLATE_DEFAULT_PERIOD[template];
  if (periodKey !== "custom" && (q.from !== undefined || q.to !== undefined)) {
    throw new ReportParamError("from and to only apply to a custom period.");
  }
  let period: ResolvedPeriod;
  try {
    period = resolvePeriod(periodKey, now, q.from, q.to);
  } catch (e) {
    throw new ReportParamError(e instanceof Error ? e.message : "Invalid period.");
  }

  const page = q.page !== undefined ? Number(q.page) : 1;
  if (page < 1) throw new ReportParamError("page must be 1 or greater.");
  const limitRaw = q.limit !== undefined ? Number(q.limit) : 50;
  if (limitRaw < 1) throw new ReportParamError("limit must be 1 or greater.");
  const limit = Math.min(limitRaw, 200);

  const filters: ParsedFilters = {};
  const filterEcho: Record<string, string> = {};
  if (q.company) {
    filters.company = new mongoose.Types.ObjectId(q.company);
    filterEcho.company = q.company;
  }
  if (q.person) {
    filters.person = new mongoose.Types.ObjectId(q.person);
    filterEcho.person = q.person;
  }
  for (const key of ["source", "channel", "stage", "outcome", "replyStatus", "priority", "submissionStatus"] as const) {
    if (q[key] !== undefined) {
      filters[key] = q[key];
      filterEcho[key] = q[key];
    }
  }

  return { template, period, filters, filterEcho, page, limit, drilldown: q.drilldown, format: q.format };
}

/** Mongo matches for every collection a report touches, from ONE parse. */
export interface ReportMatches {
  /** Touchpoints in the period, narrowed by the filters. */
  touchpoint: Record<string, unknown>;
  /** Requisitions COLLECTED in the period, narrowed by the filters. */
  requisition: Record<string, unknown>;
  /** Submissions narrowed by the filters (no period — each metric applies its own date field). */
  submission: Record<string, unknown>;
  /** Tasks narrowed by the filters (no period — each metric applies its own date field). */
  task: Record<string, unknown>;
  /** Stage-change Activity events in the period, narrowed by the filters.
   * NOTE: the stage filter is NOT applied here — legacy events have no
   * after.status, so a query-side match would drop them. The stage is
   * resolved in JS via stageEnteredByEvent (see metrics.computeKpis). */
  activity: Record<string, unknown>;
  /** The stage filter value, if any — applied in JS against the stage
   * derived by stageEnteredByEvent (see activity above). */
  stage?: string;
  /** Requisition ids matching the scope filters (null = no requisition scoping). */
  requisitionIds: mongoose.Types.ObjectId[] | null;
  /** Person ids matching the scope filters (null = no person scoping). */
  personIds: mongoose.Types.ObjectId[] | null;
}

/** Requisitions collected in [from, to]: collectedAt, falling back to createdAt. */
function requisitionPeriodClause(period: ResolvedPeriod): Record<string, unknown> {
  const range = { $gte: period.from, $lte: period.to };
  return {
    $or: [
      { collectedAt: range },
      // collectedAt: null matches both null AND missing (legacy docs).
      { collectedAt: null, createdAt: range },
    ],
  };
}

/**
 * Build the shared matches. Throws ReportParamError when a company/person
 * filter names an id that does not exist.
 */
export async function applyFilters(parsed: ParsedReportParams): Promise<ReportMatches> {
  const { period, filters } = parsed;
  const live = notArchivedFilter();

  // --- Resolve the company / person scope first ---------------------------
  let companyDoc: { _id: unknown; name: string; normalizedName: string } | null = null;
  if (filters.company) {
    companyDoc = await Company.findById(filters.company).select("name normalizedName").lean();
    if (!companyDoc) throw new ReportParamError(`company not found: ${String(filters.company)}.`);
  }
  let personExists = false;
  if (filters.person) {
    personExists = (await Person.exists({ _id: filters.person })) !== null;
    if (!personExists) throw new ReportParamError(`person not found: ${String(filters.person)}.`);
  }

  // --- Requisition scope (direct filters, WITHOUT the period) -------------
  // Id resolution ignores the period on purpose: a touchpoint in this
  // period belongs to its company/source/stage even when the requisition
  // itself was collected in an earlier period.
  const reqScope: Record<string, unknown> = { ...live };
  if (filters.company && companyDoc) {
    reqScope.$or = [
      { companyId: filters.company },
      { companyId: null, company: companyDoc.name },
    ];
  }
  if (filters.source) reqScope.source = filters.source;
  if (filters.stage) reqScope.status = filters.stage;
  if (filters.priority) reqScope.priority = filters.priority;
  if (filters.person) {
    reqScope.$and = [
      {
        $or: [{ primaryPersonId: filters.person }, { relatedPersonIds: filters.person }],
      },
    ];
  }

  const needsReqScope = Boolean(
    filters.company || filters.source || filters.stage || filters.priority || filters.person,
  );
  let requisitionIds: mongoose.Types.ObjectId[] | null = null;
  let companyPersonIds: mongoose.Types.ObjectId[] | null = null;
  if (needsReqScope) {
    const ids = await Requisition.distinct("_id", reqScope);
    requisitionIds = ids as mongoose.Types.ObjectId[];
  }
  if (filters.company) {
    const pids = await Person.distinct("_id", { ...live, companyId: filters.company });
    companyPersonIds = pids as mongoose.Types.ObjectId[];
  }

  // --- Requisition match (scope + collected in period) --------------------
  const requisition: Record<string, unknown> = {
    $and: [{ ...live }, requisitionPeriodClause(period)],
  };
  if (filters.company && companyDoc) {
    (requisition.$and as unknown[]).push({
      $or: [{ companyId: filters.company }, { companyId: null, company: companyDoc.name }],
    });
  }
  if (filters.source) (requisition.$and as unknown[]).push({ source: filters.source });
  if (filters.stage) (requisition.$and as unknown[]).push({ status: filters.stage });
  if (filters.priority) (requisition.$and as unknown[]).push({ priority: filters.priority });
  if (filters.person) {
    (requisition.$and as unknown[]).push({
      $or: [{ primaryPersonId: filters.person }, { relatedPersonIds: filters.person }],
    });
  }

  // --- Touchpoint match ----------------------------------------------------
  const tpAnd: Record<string, unknown>[] = [
    { ...live },
    { occurredAt: { $gte: period.from, $lte: period.to } },
  ];
  if (filters.company) {
    tpAnd.push({
      $or: [
        { companyId: filters.company },
        { requisitionId: { $in: requisitionIds ?? [] } },
        { personId: { $in: companyPersonIds ?? [] } },
      ],
    });
  } else if (requisitionIds !== null) {
    tpAnd.push({ requisitionId: { $in: requisitionIds } });
  }
  if (filters.person) tpAnd.push({ personId: filters.person });
  if (filters.channel) tpAnd.push({ type: filters.channel });
  if (filters.outcome) {
    tpAnd.push({ outcome: { $regex: `^\\s*${escapeRegex(filters.outcome)}\\s*$`, $options: "i" } });
  }
  if (filters.replyStatus) tpAnd.push({ replyStatus: filters.replyStatus });
  const touchpoint: Record<string, unknown> = { $and: tpAnd };

  // --- Submission match (filters only; dates are per-metric) ---------------
  const submission: Record<string, unknown> = { ...live };
  if (requisitionIds !== null) submission.requisitionId = { $in: requisitionIds };
  if (filters.submissionStatus) submission.status = filters.submissionStatus;

  // --- Task match (filters only; dates are per-metric) ---------------------
  const taskAnd: Record<string, unknown>[] = [{ ...live }];
  if (filters.priority) taskAnd.push({ priority: filters.priority });
  if (filters.person) {
    taskAnd.push({ relatedType: "person", relatedId: filters.person });
  } else if (filters.company) {
    taskAnd.push({
      $or: [
        { relatedType: "requisition", relatedId: { $in: requisitionIds ?? [] } },
        { relatedType: "person", relatedId: { $in: companyPersonIds ?? [] } },
      ],
    });
  }
  const task: Record<string, unknown> = taskAnd.length > 1 ? { $and: taskAnd } : taskAnd[0];

  // --- Activity match (stage movements in the period) ----------------------
  // Deliberately NO after.status condition here: legacy stage-change events
  // have no after snapshot (their stage lives in the "Moved to <Stage>"
  // action text), so filtering on after.status would match zero events.
  // The stage filter is applied in JS via stageEnteredByEvent instead
  // (metrics.computeKpis); the requisition scope below still applies.
  const actAnd: Record<string, unknown>[] = [
    { eventType: "requisition.stage_changed" },
    { occurredAt: { $gte: period.from, $lte: period.to } },
  ];
  if (requisitionIds !== null) {
    actAnd.push({
      $or: [{ entityId: { $in: requisitionIds } }, { "relatedIds.requisitionId": { $in: requisitionIds } }],
    });
  }
  const activity: Record<string, unknown> = { $and: actAnd };

  return {
    touchpoint,
    requisition,
    submission,
    task,
    activity,
    stage: filters.stage,
    requisitionIds,
    personIds: filters.person
      ? [filters.person]
      : filters.company
        ? companyPersonIds
        : null,
  };
}
