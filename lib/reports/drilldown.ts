/**
 * Drill-down — the exact records behind a KPI, with the SAME period +
 * filters applied as the KPI itself. Every drill-down total must equal
 * the KPI it explains (tests assert id equality against direct counts).
 *
 * Supported keys: outreachAttempts, meaningfulConversations,
 * requisitionsCollected, referralsSent, shortlisted,
 * stageMovements:<Stage>, followUpsDue, followUpsOverdue,
 * followUpsCompleted, interviews, offers, hires, uniquePeopleContacted,
 * uniqueCompaniesContacted.
 *
 * Records carry _id plus human-readable fields (personName, company,
 * channel, occurredAt, outcome, summary/notes, role, stage, ...).
 * For `interviews` one record is returned PER interview event (the KPI
 * counts events, not submissions); its _id is "<submissionId>/interview/<index>".
 */
import {
  Activity,
  CandidateSubmission,
  Company,
  Person,
  Requisition,
  Task,
  Touchpoint,
  REQUISITION_STAGES,
} from "@/lib/models";
import { isMeaningfulOutcome, resolveContactedCompanyIds, SHORTLISTED_OR_BEYOND, stageEnteredByEvent } from "./metrics";
import type { ReportMatches } from "./filters";
import type { ResolvedPeriod } from "./periods";
import { ReportParamError } from "./filters";

export type ReportRecord = Record<string, unknown>;

export const DRILLDOWN_KEYS = [
  "outreachAttempts",
  "meaningfulConversations",
  "requisitionsCollected",
  "referralsSent",
  "shortlisted",
  "followUpsDue",
  "followUpsOverdue",
  "followUpsCompleted",
  "interviews",
  "offers",
  "hires",
  "uniquePeopleContacted",
  "uniqueCompaniesContacted",
] as const;

function iso(d: unknown): string | undefined {
  if (!d) return undefined;
  const date = new Date(String(d));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function idStr(v: unknown): string | undefined {
  return v === undefined || v === null ? undefined : String(v);
}

function populatedName(v: unknown): string | undefined {
  if (v && typeof v === "object" && "name" in v) return String((v as { name: unknown }).name);
  return undefined;
}

function populatedCompany(v: unknown): string | undefined {
  if (v && typeof v === "object") {
    if ("company" in v) return String((v as { company: unknown }).company);
    if ("name" in v) return String((v as { name: unknown }).name);
  }
  return undefined;
}

function populatedRole(v: unknown): string | undefined {
  if (v && typeof v === "object" && "role" in v && (v as { role: unknown }).role) {
    return String((v as { role: unknown }).role);
  }
  return undefined;
}

function inPeriod(field: string, period: ResolvedPeriod): Record<string, unknown> {
  return { [field]: { $gte: period.from, $lte: period.to } };
}

interface TouchpointLean {
  _id: unknown;
  personId?: unknown;
  companyId?: unknown;
  requisitionId?: unknown;
  type: string;
  direction?: string;
  occurredAt?: unknown;
  notes?: string;
  outcome?: string;
  nextStep?: string;
  replyStatus?: string;
  nextFollowUpDate?: unknown;
}

function touchpointRecord(t: TouchpointLean): ReportRecord {
  return {
    _id: String(t._id),
    kind: "touchpoint",
    personName: populatedName(t.personId),
    personId: idStr(t.personId && typeof t.personId === "object" && "_id" in t.personId ? (t.personId as { _id: unknown })._id : t.personId),
    company: populatedCompany(t.companyId) ?? populatedCompany(t.personId) ?? populatedCompany(t.requisitionId),
    companyId: idStr(
      t.companyId && typeof t.companyId === "object" && "_id" in t.companyId
        ? (t.companyId as { _id: unknown })._id
        : t.companyId,
    ),
    requisition: populatedRole(t.requisitionId)
      ? `${populatedCompany(t.requisitionId) ?? ""} · ${populatedRole(t.requisitionId)}`
      : undefined,
    requisitionId: idStr(
      t.requisitionId && typeof t.requisitionId === "object" && "_id" in t.requisitionId
        ? (t.requisitionId as { _id: unknown })._id
        : t.requisitionId,
    ),
    role: populatedRole(t.requisitionId),
    channel: t.type,
    type: t.type,
    direction: t.direction ?? null,
    occurredAt: iso(t.occurredAt),
    summary: t.notes,
    notes: t.notes,
    outcome: t.outcome,
    nextStep: t.nextStep,
    replyStatus: t.replyStatus,
    nextFollowUpDate: iso(t.nextFollowUpDate),
  };
}

async function touchpointPage(
  filter: Record<string, unknown>,
  page: number,
  limit: number,
): Promise<{ records: ReportRecord[]; total: number }> {
  const total = await Touchpoint.countDocuments(filter);
  const rows = await Touchpoint.find(filter)
    .sort({ occurredAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .populate("personId", "name company role")
    .populate("companyId", "name")
    .populate("requisitionId", "role company status")
    .lean();
  return { records: (rows as unknown as TouchpointLean[]).map(touchpointRecord), total };
}

/** The period's touchpoints, most recent first (default report records). */
export async function getPeriodTouchpoints(
  _period: ResolvedPeriod,
  matches: ReportMatches,
  page: number,
  limit: number,
): Promise<{ records: ReportRecord[]; total: number }> {
  return touchpointPage(matches.touchpoint, page, limit);
}

interface SubmissionLean {
  _id: unknown;
  candidateId?: unknown;
  requisitionId?: unknown;
  status: string;
  matchScore?: number;
  matchRationale?: string;
  referredAt?: unknown;
  interviewEvents?: { date: unknown; round?: string; result?: string }[];
  offerDate?: unknown;
  hireDate?: unknown;
  resultReason?: string;
  notes?: string;
}

function submissionRecord(s: SubmissionLean): ReportRecord {
  const candidate = s.candidateId && typeof s.candidateId === "object" ? (s.candidateId as Record<string, unknown>) : null;
  const req = s.requisitionId && typeof s.requisitionId === "object" ? (s.requisitionId as Record<string, unknown>) : null;
  return {
    _id: String(s._id),
    kind: "submission",
    candidateName: candidate?.name ? String(candidate.name) : undefined,
    candidateId: idStr(candidate?._id ?? s.candidateId),
    candidateRole: candidate?.role ? String(candidate.role) : undefined,
    candidateEmail: candidate?.email ? String(candidate.email) : undefined,
    requisition: req ? `${String(req.company ?? "")} · ${String(req.role ?? "")}` : undefined,
    requisitionId: idStr(req?._id ?? s.requisitionId),
    company: req?.company ? String(req.company) : undefined,
    role: req?.role ? String(req.role) : undefined,
    stage: req?.status ? String(req.status) : undefined,
    status: s.status,
    matchScore: s.matchScore,
    matchRationale: s.matchRationale,
    referredAt: iso(s.referredAt),
    interviewEvents: (s.interviewEvents ?? []).map((e) => ({
      date: iso(e.date),
      round: e.round,
      result: e.result,
    })),
    offerDate: iso(s.offerDate),
    hireDate: iso(s.hireDate),
    resultReason: s.resultReason,
    notes: s.notes,
  };
}

async function submissionPage(
  filter: Record<string, unknown>,
  page: number,
  limit: number,
): Promise<{ records: ReportRecord[]; total: number }> {
  const total = await CandidateSubmission.countDocuments(filter);
  const rows = await CandidateSubmission.find(filter)
    .sort({ referredAt: -1, updatedAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .populate("candidateId", "name role email phone")
    .populate("requisitionId", "company role status")
    .lean();
  return { records: (rows as unknown as SubmissionLean[]).map(submissionRecord), total };
}

export async function getDrilldown(
  key: string,
  period: ResolvedPeriod,
  matches: ReportMatches,
  page: number,
  limit: number,
): Promise<{ records: ReportRecord[]; total: number }> {
  const tp = matches.touchpoint;

  if (key === "outreachAttempts") {
    return touchpointPage({ ...tp, direction: { $in: ["Outbound", null] } }, page, limit);
  }
  if (key === "meaningfulConversations") {
    // Same set the KPI counts: outcome in the meaningful set. Mongo has
    // no trim+lowercase index, so filter the period's touchpoints in
    // memory — the set is already bounded by period + filters.
    const rows = await Touchpoint.find(tp)
      .sort({ occurredAt: -1 })
      .populate("personId", "name company role")
      .populate("companyId", "name")
      .populate("requisitionId", "role company status")
      .lean();
    const meaningful = (rows as unknown as TouchpointLean[]).filter((t) => isMeaningfulOutcome(t.outcome));
    const total = meaningful.length;
    const slice = meaningful.slice((page - 1) * limit, page * limit);
    return { records: slice.map(touchpointRecord), total };
  }
  if (key === "requisitionsCollected") {
    const total = await Requisition.countDocuments(matches.requisition);
    const rows = await Requisition.find(matches.requisition)
      .sort({ collectedAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("primaryPersonId", "name company")
      .lean();
    return {
      total,
      records: rows.map((r) => ({
        _id: String(r._id),
        kind: "requisition",
        company: r.company,
        companyId: idStr(r.companyId),
        role: r.role,
        source: r.source,
        stage: r.status,
        status: r.status,
        priority: r.priority,
        headcount: r.headcount,
        location: r.location,
        contactPerson: populatedName(r.primaryPersonId),
        collectedAt: iso(r.collectedAt ?? r.createdAt),
        receivedDate: iso(r.receivedDate),
        deadline: iso(r.deadline),
        stageUpdatedAt: iso(r.stageUpdatedAt),
        notes: r.notes,
      })),
    };
  }
  if (key === "referralsSent") {
    return submissionPage({ ...matches.submission, ...inPeriod("referredAt", period) }, page, limit);
  }
  if (key === "shortlisted") {
    // Same definition as kpis.shortlisted: submissions created in the
    // period that reached at least Shortlisted.
    return submissionPage(
      {
        ...matches.submission,
        ...inPeriod("createdAt", period),
        status: { $in: [...SHORTLISTED_OR_BEYOND] },
      },
      page,
      limit,
    );
  }
  if (key === "offers") {
    return submissionPage({ ...matches.submission, ...inPeriod("offerDate", period) }, page, limit);
  }
  if (key === "hires") {
    return submissionPage({ ...matches.submission, ...inPeriod("hireDate", period) }, page, limit);
  }
  if (key === "interviews") {
    const rows = await CandidateSubmission.find(matches.submission)
      .populate("candidateId", "name role email phone")
      .populate("requisitionId", "company role status")
      .lean();
    const events: ReportRecord[] = [];
    for (const s of rows as unknown as SubmissionLean[]) {
      (s.interviewEvents ?? []).forEach((e, i) => {
        const d = e.date ? new Date(String(e.date)) : null;
        if (!d || Number.isNaN(d.getTime())) return;
        if (d < period.from || d > period.to) return;
        events.push({
          ...submissionRecord(s),
          _id: `${String(s._id)}/interview/${i}`,
          kind: "interview",
          submissionId: String(s._id),
          eventIndex: i,
          interviewDate: iso(e.date),
          interviewRound: e.round,
          interviewResult: e.result,
        });
      });
    }
    events.sort((a, b) => String(b.interviewDate ?? "").localeCompare(String(a.interviewDate ?? "")));
    const total = events.length;
    return { records: events.slice((page - 1) * limit, page * limit), total };
  }
  if (key === "followUpsDue" || key === "followUpsOverdue" || key === "followUpsCompleted") {
    const dateFilter =
      key === "followUpsDue"
        ? { status: { $ne: "Done" }, dueDate: { $gte: period.from, $lte: period.to } }
        : key === "followUpsOverdue"
          ? { status: { $ne: "Done" }, dueDate: { $lt: period.from } }
          : inPeriod("completedAt", period);
    const filter = { ...matches.task, ...dateFilter };
    const total = await Task.countDocuments(filter);
    const rows = await Task.find(filter)
      .sort({ dueDate: 1, completedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return {
      total,
      records: rows.map((t) => ({
        _id: String(t._id),
        kind: "task",
        title: t.title,
        description: t.description,
        status: t.status,
        done: t.done,
        priority: t.priority,
        dueDate: iso(t.dueDate),
        completedAt: iso(t.completedAt),
        assignedTo: t.assignedTo,
        relatedType: t.relatedType,
        relatedId: idStr(t.relatedId),
        relatedLabel: t.relatedLabel,
      })),
    };
  }
  if (key === "uniquePeopleContacted") {
    const ids = await Touchpoint.distinct("personId", { ...tp, personId: { $exists: true, $ne: null } });
    const total = ids.length;
    const rows = await Person.find({ _id: { $in: ids } })
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return {
      total,
      records: rows.map((p) => ({
        _id: String(p._id),
        kind: "person",
        personName: p.name,
        name: p.name,
        role: p.role,
        company: p.company,
        companyId: idStr(p.companyId),
        email: p.email,
        phone: p.phone,
        whatsapp: p.whatsapp,
        linkedin: p.linkedin,
        connectionStatus: p.connectionStatus,
        lastContactedAt: iso(p.lastContactedAt),
      })),
    };
  }
  if (key === "uniqueCompaniesContacted") {
    const ids = await resolveContactedCompanyIds(matches);
    const total = ids.length;
    const rows = await Company.find({ _id: { $in: ids } })
      .sort({ name: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return {
      total,
      records: rows.map((c) => ({
        _id: String(c._id),
        kind: "company",
        company: c.name,
        name: c.name,
        website: c.website,
        industry: c.industry,
        location: c.location,
        relationshipStatus: c.relationshipStatus,
        source: c.source,
      })),
    };
  }
  if (key.startsWith("stageMovements:")) {
    const stage = key.slice("stageMovements:".length);
    if (!(REQUISITION_STAGES as readonly string[]).includes(stage)) {
      throw new ReportParamError(
        `Unknown drill-down stage "${stage}". Use stageMovements:<Stage> with a valid stage.`,
      );
    }
    // Resolve the entered stage in JS (stageEnteredByEvent) so legacy
    // events without after.status match exactly like the KPI counts them.
    const all = await Activity.find(matches.activity).sort({ occurredAt: -1 }).lean();
    const rows = all.filter((a) => stageEnteredByEvent(a) === stage);
    const total = rows.length;
    const pageRows = rows.slice((page - 1) * limit, page * limit);
    return {
      total,
      records: pageRows.map((a) => ({
        _id: String(a._id),
        kind: "stageMovement",
        action: a.action,
        eventType: a.eventType,
        entityLabel: a.entityLabel,
        stageEntered: stageEnteredByEvent(a),
        stageFrom: (a.before as Record<string, unknown> | undefined)?.status,
        occurredAt: iso(a.occurredAt),
        actorName: a.actorName,
        requisitionId: idStr(
          (a.relatedIds as { requisitionId?: unknown } | undefined)?.requisitionId ?? a.entityId,
        ),
        details: a.details,
      })),
    };
  }
  if (key === "stageMovements") {
    throw new ReportParamError(
      "stageMovements needs a stage: use stageMovements:<Stage>, e.g. stageMovements:Booked.",
    );
  }
  throw new ReportParamError(
    `Unknown drill-down key "${key}". Supported keys: ${[...DRILLDOWN_KEYS, "stageMovements:<Stage>"].join(", ")}.`,
  );
}
