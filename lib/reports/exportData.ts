/**
 * Export data collection — the rows for the Excel workbook, gathered with
 * the SAME period + filters (the same ReportMatches) as the JSON report,
 * so an export can never disagree with the on-screen report.
 */
import { CandidateSubmission, Company, Person, Requisition, Task, Touchpoint, User } from "@/lib/models";
import type { ReportMatches } from "./filters";
import type { ResolvedPeriod } from "./periods";
import type {
  ActivityExportRow,
  CompanyExportRow,
  PersonExportRow,
  ReferralExportRow,
  ReportExportInput,
  RequisitionExportRow,
  TaskExportRow,
} from "@/lib/export/excel";
import type { ReportCohortConversion, ReportKpis, ReportTrendPoint } from "@/lib/types";

function toDate(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

function nameOf(v: unknown): string {
  if (v && typeof v === "object" && "name" in v && (v as { name: unknown }).name) {
    return String((v as { name: unknown }).name);
  }
  return "";
}

/** A populated ref (or plain object) as a record; null for ids/scalars. */
function asRec(v: unknown): Record<string, unknown> | null {
  if (v && typeof v === "object" && !Array.isArray(v) && ("name" in v || "company" in v || "role" in v)) {
    return v as unknown as Record<string, unknown>;
  }
  return null;
}

/**
 * Collect every export row. `kpis`/`cohortConversion`/`trend` are passed
 * through from the already-computed report so the workbook's Summary
 * sheet shows exactly the KPIs the API returned.
 */
export async function collectExportData(
  period: ResolvedPeriod,
  matches: ReportMatches,
  kpis: ReportKpis,
  cohortConversion: ReportCohortConversion,
  trend: ReportTrendPoint[],
  template: string,
  filterEcho: Record<string, string>,
): Promise<ReportExportInput> {
  const [touchpoints, requisitions, referrals, tasks, users] = await Promise.all([
    Touchpoint.find(matches.touchpoint)
      .sort({ occurredAt: -1 })
      .populate("personId", "name company role")
      .populate("companyId", "name")
      .populate("requisitionId", "role company status")
      .lean(),
    Requisition.find(matches.requisition)
      .sort({ collectedAt: -1, createdAt: -1 })
      .populate("primaryPersonId", "name")
      .lean(),
    CandidateSubmission.find({ ...matches.submission, referredAt: { $gte: period.from, $lte: period.to } })
      .sort({ referredAt: -1 })
      .populate("candidateId", "name role email phone")
      .populate("requisitionId", "company role status")
      .lean(),
    Task.find({
      ...matches.task,
      $or: [
        { dueDate: { $lte: period.to }, status: { $ne: "Done" } },
        { completedAt: { $gte: period.from, $lte: period.to } },
      ],
    })
      .sort({ dueDate: 1 })
      .lean(),
    User.find({}).select("name").lean(),
  ]);

  const actorNames = new Map(users.map((u) => [String(u._id), u.name]));
  const ownerName = (ownerId: unknown): string => {
    if (!ownerId) return "";
    return actorNames.get(String(ownerId)) ?? String(ownerId);
  };

  // Latest touchpoint nextStep per requisition (the "next action" column).
  const reqIds = requisitions.map((r) => r._id);
  const latestNotes = await Touchpoint.find({ requisitionId: { $in: reqIds } })
    .sort({ occurredAt: -1 })
    .select("requisitionId nextStep occurredAt")
    .lean();
  const nextActionByReq = new Map<string, string>();
  for (const t of latestNotes) {
    const key = String(t.requisitionId);
    if (!nextActionByReq.has(key) && t.nextStep) nextActionByReq.set(key, t.nextStep);
  }

  const activities: ActivityExportRow[] = touchpoints.map((t) => {
    const person = asRec(t.personId);
    const company = asRec(t.companyId);
    const req = asRec(t.requisitionId);
    return {
      id: String(t._id),
      personName: person?.name ? String(person.name) : "",
      company: company?.name
        ? String(company.name)
        : person?.company
          ? String(person.company)
          : req?.company
            ? String(req.company)
            : "",
      requisition: req ? `${String(req.company ?? "")} · ${String(req.role ?? "")}` : "",
      channel: t.type,
      direction: (t as { direction?: string }).direction ?? "",
      occurredAt: toDate(t.occurredAt),
      summary: t.notes ?? "",
      outcome: t.outcome ?? "",
      replyStatus: t.replyStatus,
      nextFollowUp: toDate(t.nextFollowUpDate),
      actor: ownerName((t as { ownerId?: unknown }).ownerId),
    };
  });

  const requisitionRows: RequisitionExportRow[] = requisitions.map((r) => ({
    id: String(r._id),
    role: r.role,
    company: r.company,
    source: r.source,
    stage: r.status,
    collectedAt: toDate(r.collectedAt ?? r.createdAt),
    receivedDate: toDate(r.receivedDate),
    stageUpdatedAt: toDate(r.stageUpdatedAt),
    priority: r.priority,
    deadline: toDate(r.deadline),
    openings: r.headcount,
    nextAction: nextActionByReq.get(String(r._id)) ?? "",
    contactPerson: nameOf(r.primaryPersonId),
  }));

  const referralRows: ReferralExportRow[] = referrals.map((s) => {
    const candidate = asRec(s.candidateId);
    const req = asRec(s.requisitionId);
    return {
      id: String(s._id),
      candidate: candidate?.name ? String(candidate.name) : String(s.candidateId ?? ""),
      requisition: req ? `${String(req.company ?? "")} · ${String(req.role ?? "")}` : "",
      company: req?.company ? String(req.company) : "",
      matchRationale: s.matchRationale ?? "",
      matchScore: s.matchScore,
      referredAt: toDate(s.referredAt),
      interviews: (s.interviewEvents ?? [])
        .map((e) => {
          const d = toDate(e.date);
          const ds = d ? `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}` : "";
          return [ds, e.round ?? "", e.result ?? ""].filter(Boolean).join(" — ");
        })
        .join("\n"),
      offerDate: toDate(s.offerDate),
      hireDate: toDate(s.hireDate),
      status: s.status,
    };
  });

  const taskRows: TaskExportRow[] = tasks.map((t) => ({
    id: String(t._id),
    title: t.title,
    dueDate: toDate(t.dueDate),
    status: t.status,
    completedAt: toDate(t.completedAt),
    priority: t.priority,
    linked: t.relatedLabel ?? (t.relatedId ? `${t.relatedType}: ${String(t.relatedId)}` : ""),
    assignedTo: t.assignedTo ?? "",
  }));

  // Companies in scope: the filtered company, else companies behind the
  // period's requisitions / touchpoints. Their people form the directory.
  const toIdStrings = (ids: unknown[]): string[] =>
    ids.filter((v) => v !== null && v !== undefined).map((v) => String(v));
  let companyIds: string[];
  if (matches.requisitionIds !== null) {
    const fromReqs = await Requisition.distinct("companyId", { _id: { $in: matches.requisitionIds } });
    const fromTps = await Touchpoint.distinct("companyId", matches.touchpoint);
    companyIds = [...new Set([...toIdStrings(fromReqs), ...toIdStrings(fromTps)])];
  } else {
    const fromReqs = await Requisition.distinct("companyId", matches.requisition);
    const fromTps = await Touchpoint.distinct("companyId", matches.touchpoint);
    companyIds = [...new Set([...toIdStrings(fromReqs), ...toIdStrings(fromTps)])];
  }
  const companies = await Company.find({ _id: { $in: companyIds }, archivedAt: null })
    .sort({ name: 1 })
    .lean();
  const people = await Person.find({ companyId: { $in: companyIds }, archivedAt: null })
    .sort({ company: 1, name: 1 })
    .lean();
  const peopleByCompany = new Map<string, PersonExportRow[]>();
  for (const p of people) {
    const key = String(p.companyId ?? "");
    const row: PersonExportRow = {
      id: String(p._id),
      name: p.name,
      role: p.role ?? "",
      company: p.company,
      email: p.email ?? "",
      phone: p.phone ?? "",
      whatsapp: p.whatsapp ?? "",
      linkedin: p.linkedin ?? "",
      connectionStatus: p.connectionStatus,
    };
    const list = peopleByCompany.get(key) ?? [];
    list.push(row);
    peopleByCompany.set(key, list);
  }
  const companyRows: CompanyExportRow[] = companies.map((c) => ({
    id: String(c._id),
    name: c.name,
    relationshipStatus: c.relationshipStatus,
    website: c.website ?? "",
    industry: c.industry ?? "",
    location: c.location ?? "",
    source: c.source ?? "",
    notes: c.notes ?? "",
    people: peopleByCompany.get(String(c._id)) ?? [],
  }));

  return {
    template,
    period: { key: period.key, label: period.label, from: period.from, to: period.to, timezone: period.timezone },
    generatedAt: new Date(),
    filters: filterEcho,
    kpis,
    cohortConversion,
    trend,
    activities,
    requisitions: requisitionRows,
    referrals: referralRows,
    tasks: taskRows,
    companies: companyRows,
  };
}
