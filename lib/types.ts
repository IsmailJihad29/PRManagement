// Shared plain-object shapes returned by the API (lean JSON, _id as string).
export interface RequisitionDTO {
  _id: string;
  company: string;
  companyId?: string;
  primaryPersonId?: string;
  relatedPersonIds?: string[];
  role: string;
  source: string;
  sourceLink?: string;
  headcount: number;
  skills: string[];
  budget?: string;
  salaryMin?: number;
  salaryMax?: number;
  location?: string;
  priority: string;
  receivedDate: string;
  collectedAt?: string;
  status: string;
  closeReason?: string;
  notes?: string;
  tags: string[];
  assignedTo?: string;
  deadline?: string;
  createdBy?: string;
  ownerId?: string;
  stageUpdatedAt: string;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonDTO {
  _id: string;
  name: string;
  role?: string;
  company: string;
  companyId?: string;
  email?: string;
  phone?: string;
  whatsapp?: string;
  linkedin?: string;
  connectionStatus: string;
  preferredChannel?: string;
  lastContactedAt?: string;
  nextFollowUpAt?: string;
  notes?: string;
  requisitionId?: string;
  ownerId?: string;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TouchpointDTO {
  _id: string;
  requisitionId?: string;
  personId?: string;
  companyId?: string;
  type: string;
  /** Outbound / Inbound; absent on legacy touchpoints (counts as an attempt). */
  direction?: string;
  date: string;
  occurredAt?: string;
  notes?: string;
  outcome?: string;
  nextStep?: string;
  replyStatus: string;
  nextFollowUpDate?: string;
  ownerId?: string;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskDTO {
  _id: string;
  title: string;
  description?: string;
  priority: string;
  dueDate?: string;
  done: boolean;
  status?: string;
  completedAt?: string;
  assignedTo?: string;
  relatedType: string;
  relatedId?: string;
  relatedLabel?: string;
  touchpointId?: string;
  ownerId?: string;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityDTO {
  _id: string;
  action: string;
  eventType?: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  actorId?: string;
  actorName?: string;
  occurredAt?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  details?: string;
  createdAt: string;
}

export interface CompanyDTO {
  _id?: string;
  name?: string;
  company: string;
  normalizedName?: string;
  website?: string;
  industry?: string;
  location?: string;
  source?: string;
  relationshipStatus?: string;
  archivedAt?: string | null;
  requisitions: number;
  people: number;
  candidates: number;
  placed: number;
  activePartners: number;
  partnerStatus: string;
  latestActivity?: string;
  /** Latest Touchpoint.occurredAt for this company (any link path). */
  lastTouchAt?: string;
  /** CandidateSubmissions with a referredAt for this company's requisitions. */
  referrals?: number;
  /** Requisitions in New / Contacting / Booked / Shortlisting. */
  openRequisitions?: number;
  /** Partner = relationshipStatus "Active Partner" OR ≥1 requisition in Booked/Shortlisting/Referred/Placed. */
  partnered?: boolean;
  contacts: PersonDTO[];
  requisitionList: RequisitionDTO[];
}

// --- Reports (Reports phase) — period-based shape. The old all-time
// aggregate fields (bySource/byStage/conversion/monthly, ...) are GONE
// from the API response; the frontend is being rewritten to match.
// DEPRECATED legacy fields below are optional, never sent by the API,
// and exist ONLY so the in-flight Dashboard.tsx (which still renders
// the old report view) keeps compiling until that rewrite lands.
// Delete them together with the old Dashboard report view.
export interface ReportPeriod {
  key: string;
  label: string;
  /** Inclusive start, ISO instant (00:00 Dhaka on the first day). */
  from: string;
  /** Inclusive end, ISO instant (23:59:59.999 Dhaka on the last day). */
  to: string;
  timezone: "Asia/Dhaka";
}

export interface ReportKpis {
  outreachAttempts: number;
  meaningfulConversations: number;
  uniquePeopleContacted: number;
  uniqueCompaniesContacted: number;
  requisitionsCollected: number;
  /** Stage movements in the period, grouped by the stage ENTERED. */
  stageMovements: Record<string, number>;
  stageMovementsTotal: number;
  referralsSent: number;
  /** Resumes shortlisted in the period (submissions created in the period that reached at least Shortlisted). */
  shortlisted: number;
  distinctCandidatesReferred: number;
  distinctRequisitionsReferred: number;
  interviews: number;
  offers: number;
  hires: number;
  followUpsDue: number;
  followUpsOverdue: number;
  followUpsCompleted: number;
  waitingForReply: number;
}

export interface ReportCohortConversion {
  cohortSize: number;
  /** Null (not 0) when the cohort is empty. */
  booked: number | null;
  referred: number | null;
  placed: number | null;
  bookedPct: number | null;
  referredPct: number | null;
  placedPct: number | null;
  label: string;
}

export interface ReportTrendPoint {
  /** Dhaka date, YYYY-MM-DD. */
  date: string;
  /** e.g. "Sun 7 Dec". */
  label: string;
  outreachAttempts: number;
  meaningfulConversations: number;
  requisitionsCollected: number;
  referralsSent: number;
}

/** One drill-down / activity record: _id plus human-readable fields. */
export type ReportRecord = Record<string, unknown>;

export interface ReportDTO {
  template: string;
  period: ReportPeriod;
  /** Echo of the active filters (string values, only the ones set). */
  filters: Record<string, string>;
  generatedAt: string;
  kpis: ReportKpis;
  cohortConversion: ReportCohortConversion;
  trend: ReportTrendPoint[];
  /** Drill-down records when ?drilldown= is given, else the period's touchpoints (most recent first). */
  records: ReportRecord[];
  totalRecords: number;
  page: number;
  limit: number;
}

export interface CandidateDTO {
  _id: string;
  name: string;
  role?: string;
  skills: string[];
  experienceYears?: number;
  phone?: string;
  email?: string;
  linkedin?: string;
  resumeLink?: string;
  status: string;
  requisitionId?: string;
  ownerId?: string;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubmissionDTO {
  _id: string;
  candidateId: string | { _id: string; name: string; role?: string; email?: string; phone?: string };
  requisitionId: string | { _id: string; company: string; role: string; status: string };
  matchScore?: number;
  matchRationale?: string;
  matchMethod?: string;
  status: string;
  referredAt?: string;
  interviewEvents?: { date: string; round?: string; result?: string }[];
  offerDate?: string;
  hireDate?: string;
  resultReason?: string;
  notes?: string;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionUserDTO {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface StatsDTO {
  totalRequisitions: number;
  booked: number;
  inFollowUp: number;
  referred: number;
  activePartners: number;
  followUpsDue: number;
  followUpsOverdue: number;
  totalPeople: number;
  totalCandidates: number;
  placed: number;
  byStage: Record<string, number>;
  /** Touchpoints of type "Visit" (all-time, not archived). */
  companyVisits: number;
  /** Distinct companies behind those visits (companyId, or the company
      of the linked requisition / person when the visit has no companyId). */
  companiesVisited: number;
  /** Candidates with status "Shortlisted". */
  shortlistingCandidates: number;
  /** Candidates with status "Sent as Referral". */
  referredCandidates: number;
  /** Hired / placed candidates: Candidate status "Placed" plus distinct
      candidates with a CandidateSubmission status "Hired" who are not
      already counted as Placed (so nobody is counted twice). */
  hiredCount: number;
}
