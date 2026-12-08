import mongoose, { Document, Model, Schema } from "mongoose";

// ---------------------------------------------------------------------------
// Shared value lists — these are the exact stages / statuses used everywhere
// in the dashboard, so the pipeline, directory and forms can never drift.
// ---------------------------------------------------------------------------
export const REQUISITION_STAGES = [
  "New",
  "Contacting",
  "Booked",
  "Shortlisting",
  "Referred",
  // "Placed" is a distinct successful outcome (Phase 1). "Closed" means a
  // non-placement terminal outcome and requires a close reason.
  "Placed",
  "Closed",
] as const;

export const SOURCES = [
  "Facebook",
  "WhatsApp",
  "Instagram",
  "LinkedIn",
  "Other",
] as const;

export const CONNECTION_STATUSES = [
  "To Find",
  "To Contact",
  "Connecting",
  "Connected",
  "Active Partner",
  "Dormant",
] as const;

export const TOUCHPOINT_TYPES = [
  "Email",
  "WhatsApp",
  "Phone Call",
  "Meeting",
  "LinkedIn",
  "Visit",
  "Other",
] as const;

export const TOUCHPOINT_DIRECTIONS = ["Outbound", "Inbound"] as const;

// Suggested outcome values for a touchpoint (Phase 2 UI offers these as
// choices; the field stays free text at the database level so legacy notes
// with an empty or custom outcome keep working).
export const TOUCHPOINT_OUTCOMES = [
  "Connected",
  "No answer",
  "Interested",
  "Not hiring",
  "Asked to send CVs",
  "Meeting booked",
  "Other",
] as const;

export const REPLY_STATUSES = ["Waiting for reply", "Replied", "No reply yet"] as const;

export const TASK_PRIORITIES = ["Low", "Medium", "High"] as const;

export const TASK_RELATED_TYPES = ["requisition", "person", "candidate", "general"] as const;

// Task.status is the source of truth for "is this task done"; `done` is a
// legacy boolean kept in sync by a pre-save hook so old code keeps working.
export const TASK_STATUSES = ["Open", "In Progress", "Done"] as const;

export const CANDIDATE_STATUSES = [
  "Shortlisted",
  "Sent as Referral",
  "Placed",
  "Rejected",
] as const;

// NOTE: Candidate.status is a GLOBAL status (one per candidate) and is
// deprecated as the source of truth. Per-requisition outcomes live on
// CandidateSubmission (see below); Candidate.status is kept only as a
// display fallback until the Phase 2 submission UI lands.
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
] as const;

export const PRIORITIES = ["Low", "Medium", "High"] as const;

export const ROLES = ["Admin", "Member"] as const;

export const RELATIONSHIP_STATUSES = [
  "New",
  "Active Partner",
  "Dormant",
  "Not a fit",
] as const;

export const EVENT_TYPES = [
  "requisition.created",
  "requisition.stage_changed",
  "requisition.archived",
  "requisition.restored",
  "touchpoint.created",
  "touchpoint.edited",
  "touchpoint.deleted",
  "person.created",
  "person.updated",
  "person.attached",
  "person.detached",
  "company.created",
  "company.updated",
  "company.archived",
  "company.restored",
  "candidate.created",
  "candidate.matched",
  "candidate.shortlisted",
  "candidate.referred",
  "candidate.hired",
  "candidate.updated",
  "task.created",
  "task.completed",
  "task.updated",
  "import.completed",
  "export.generated",
  "auth.login",
  "auth.logout",
  "user.created",
  "user.updated",
  "record.updated",
] as const;

// ---------------------------------------------------------------------------
// Soft delete — every core record carries archivedAt (null = live).
// Lists exclude archived records by default; DELETE endpoints archive
// instead of hard-deleting. Use notArchivedFilter() in queries.
// ---------------------------------------------------------------------------
export function notArchivedFilter(): Record<string, unknown> {
  // { archivedAt: null } matches both "field missing" (legacy docs) and
  // "explicitly null" — so pre-Phase-1 records are live by default.
  return { archivedAt: null };
}

// ---------------------------------------------------------------------------
// User — authentication. Passwords are NEVER stored in plain text;
// passwordHash is a bcrypt hash (see lib/auth.ts). The first Admin is
// created through the one-time /setup flow — there is no default password.
// ---------------------------------------------------------------------------
export interface IUser extends Document {
  name: string;
  email: string;
  passwordHash: string;
  role: string;
  isActive: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 200,
      unique: true,
      index: true,
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: [...ROLES], default: "Member" },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Session — one row per login. Only the SHA-256 hash of the random token is
// stored; the raw token lives only in the HttpOnly cookie. Sessions expire
// after 7 days (TTL index on expiresAt) and are deleted on logout.
// ---------------------------------------------------------------------------
export interface ISession extends Document {
  userId: mongoose.Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string;
  ip?: string;
  createdAt: Date;
  updatedAt: Date;
}

const SessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true },
    userAgent: { type: String, trim: true, maxlength: 500 },
    ip: { type: String, trim: true, maxlength: 100 },
  },
  { timestamps: true }
);
// MongoDB removes expired sessions automatically.
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// ---------------------------------------------------------------------------
// Company — the parent record for people and requisitions. Companies are
// identified by a stable ObjectId (companyId), NOT by their name string.
// normalizedName is the duplicate-detection key: lowercase, trimmed,
// punctuation collapsed to single spaces.
// ---------------------------------------------------------------------------
export interface ICompany extends Document {
  name: string;
  normalizedName: string;
  website?: string;
  industry?: string;
  location?: string;
  source?: string;
  relationshipStatus: string;
  ownerId?: mongoose.Types.ObjectId;
  notes?: string;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CompanySchema = new Schema<ICompany>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 200,
      unique: true,
      index: true,
    },
    website: { type: String, trim: true, maxlength: 500 },
    industry: { type: String, trim: true, maxlength: 200 },
    location: { type: String, trim: true, maxlength: 200 },
    source: { type: String, trim: true, maxlength: 200 },
    relationshipStatus: {
      type: String,
      enum: [...RELATIONSHIP_STATUSES],
      default: "New",
    },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    notes: { type: String, trim: true, maxlength: 5000 },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Requisition — one hiring need collected from a company.
// A requisition is what you collect first; the contact person is found next.
// ---------------------------------------------------------------------------
export interface IRequisition extends Document {
  company: string;
  companyId?: mongoose.Types.ObjectId;
  primaryPersonId?: mongoose.Types.ObjectId;
  relatedPersonIds: mongoose.Types.ObjectId[];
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
  receivedDate: Date;
  collectedAt?: Date;
  status: string;
  closeReason?: string;
  notes?: string;
  // Step-by-step flow + team polish (all optional — old records still work).
  tags: string[];
  assignedTo?: string;
  deadline?: Date;
  createdBy?: string;
  ownerId?: mongoose.Types.ObjectId;
  stageUpdatedAt: Date;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const RequisitionSchema = new Schema<IRequisition>(
  {
    // `company` (string) is kept during the transition so old code and
    // exports keep working. It is DEPRECATED as a relationship key:
    // companyId is the key. Never match companies by string again.
    company: { type: String, required: true, trim: true, maxlength: 200 },
    companyId: { type: Schema.Types.ObjectId, ref: "Company", index: true },
    primaryPersonId: { type: Schema.Types.ObjectId, ref: "Person" },
    relatedPersonIds: { type: [Schema.Types.ObjectId], ref: "Person", default: [] },
    role: { type: String, required: true, trim: true, maxlength: 200 },
    source: { type: String, enum: [...SOURCES], default: "Other" },
    sourceLink: { type: String, trim: true, maxlength: 1000 },
    headcount: { type: Number, default: 1, min: 1, max: 10000 },
    skills: { type: [String], default: [] },
    budget: { type: String, trim: true, maxlength: 200 },
    salaryMin: { type: Number, min: 0 },
    salaryMax: { type: Number, min: 0 },
    location: { type: String, trim: true, maxlength: 200 },
    priority: { type: String, enum: [...PRIORITIES], default: "Medium" },
    receivedDate: { type: Date, default: () => new Date() },
    collectedAt: { type: Date },
    status: { type: String, enum: [...REQUISITION_STAGES], default: "New", index: true },
    closeReason: { type: String, trim: true, maxlength: 1000 },
    notes: { type: String, trim: true, maxlength: 5000 },
    tags: { type: [String], default: [] },
    assignedTo: { type: String, trim: true, maxlength: 200 },
    deadline: { type: Date },
    createdBy: { type: String, trim: true, maxlength: 200 },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    stageUpdatedAt: { type: Date, default: () => new Date() },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);
RequisitionSchema.index({ companyId: 1, status: 1 });
RequisitionSchema.index({ createdAt: -1 });

// ---------------------------------------------------------------------------
// Person / Contact — the human you connect with at a company.
// This is the heart of PR Partner Relation Management: find who to contact,
// establish the connection, and keep every contact detail in one place.
// A person may exist before any requisition (e.g. a partner you already know).
// ---------------------------------------------------------------------------
export interface IPerson extends Document {
  name: string;
  role?: string;
  company: string;
  companyId?: mongoose.Types.ObjectId;
  email?: string;
  phone?: string;
  whatsapp?: string;
  linkedin?: string;
  connectionStatus: string;
  preferredChannel?: string;
  lastContactedAt?: Date;
  nextFollowUpAt?: Date;
  notes?: string;
  requisitionId?: mongoose.Types.ObjectId;
  ownerId?: mongoose.Types.ObjectId;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const PersonSchema = new Schema<IPerson>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    role: { type: String, trim: true, maxlength: 200 },
    company: { type: String, required: true, trim: true, maxlength: 200 },
    companyId: { type: Schema.Types.ObjectId, ref: "Company", index: true },
    email: { type: String, trim: true, lowercase: true, maxlength: 200, index: true },
    phone: { type: String, trim: true, maxlength: 50 },
    whatsapp: { type: String, trim: true, maxlength: 50 },
    linkedin: { type: String, trim: true, maxlength: 500 },
    connectionStatus: {
      type: String,
      enum: [...CONNECTION_STATUSES],
      default: "To Find",
    },
    preferredChannel: { type: String, trim: true, maxlength: 50 },
    lastContactedAt: { type: Date },
    nextFollowUpAt: { type: Date },
    notes: { type: String, trim: true, maxlength: 5000 },
    requisitionId: { type: Schema.Types.ObjectId, ref: "Requisition" },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Touchpoint / Communication note — one email, WhatsApp message, phone call
// or meeting with a contact. This is the communication timeline: who you
// spoke to, what they said / promised, what the next step is, and when the
// next follow-up is due. A note may belong to a requisition, to a person,
// or to both (requisitionId is optional so a person-level note works).
// occurredAt is when the interaction REALLY happened (may differ from
// createdAt when a note is logged later); date is kept for compatibility.
// ---------------------------------------------------------------------------
export interface ITouchpoint extends Document {
  requisitionId?: mongoose.Types.ObjectId;
  personId?: mongoose.Types.ObjectId;
  companyId?: mongoose.Types.ObjectId;
  type: string;
  /**
   * Outbound / Inbound. OPTIONAL with no default: touchpoints recorded
   * before this field existed have no direction, and the Reports phase
   * counts those legacy touchpoints as outreach attempts (see
   * lib/reports/metrics.ts). Never backfill a direction.
   */
  direction?: string;
  date: Date;
  occurredAt: Date;
  notes?: string;
  outcome?: string;
  nextStep?: string;
  replyStatus: string;
  nextFollowUpDate?: Date;
  ownerId?: mongoose.Types.ObjectId;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const TouchpointSchema = new Schema<ITouchpoint>(
  {
    requisitionId: {
      type: Schema.Types.ObjectId,
      ref: "Requisition",
      index: true,
    },
    personId: { type: Schema.Types.ObjectId, ref: "Person", index: true },
    companyId: { type: Schema.Types.ObjectId, ref: "Company", index: true },
    type: { type: String, enum: [...TOUCHPOINT_TYPES], required: true },
    direction: { type: String, enum: [...TOUCHPOINT_DIRECTIONS] },
    date: { type: Date, default: () => new Date() },
    occurredAt: { type: Date, default: () => new Date(), index: true },
    notes: { type: String, trim: true, maxlength: 10000 },
    outcome: { type: String, trim: true, maxlength: 500 },
    nextStep: { type: String, trim: true, maxlength: 1000 },
    replyStatus: {
      type: String,
      enum: [...REPLY_STATUSES],
      default: "Waiting for reply",
    },
    nextFollowUpDate: { type: Date },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Candidate — a person shortlisted for a requisition and sent as a referral.
// The profile is independent of any one job; per-job outcomes live on
// CandidateSubmission. `status` is deprecated (see CANDIDATE_STATUSES note).
// ---------------------------------------------------------------------------
export interface ICandidate extends Document {
  name: string;
  role?: string;
  skills: string[];
  experienceYears?: number;
  phone?: string;
  email?: string;
  linkedin?: string;
  resumeLink?: string;
  status: string;
  requisitionId?: mongoose.Types.ObjectId;
  ownerId?: mongoose.Types.ObjectId;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CandidateSchema = new Schema<ICandidate>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    role: { type: String, trim: true, maxlength: 200 },
    skills: { type: [String], default: [] },
    experienceYears: { type: Number, min: 0, max: 100 },
    phone: { type: String, trim: true, maxlength: 50 },
    email: { type: String, trim: true, lowercase: true, maxlength: 200 },
    linkedin: { type: String, trim: true, maxlength: 500 },
    resumeLink: { type: String, trim: true, maxlength: 1000 },
    status: { type: String, enum: [...CANDIDATE_STATUSES], default: "Shortlisted" },
    requisitionId: { type: Schema.Types.ObjectId, ref: "Requisition" },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// CandidateSubmission — ONE candidate's application/referral for ONE
// requisition. This is the per-job record the old global Candidate.status
// could never express: the same candidate can be Hired for job A and
// Rejected for job B. (candidateId, requisitionId) is unique.
// ---------------------------------------------------------------------------
export interface IInterviewEvent {
  date: Date;
  round?: string;
  result?: string;
}

export interface ICandidateSubmission extends Document {
  candidateId: mongoose.Types.ObjectId;
  requisitionId: mongoose.Types.ObjectId;
  matchScore?: number;
  matchRationale?: string;
  matchMethod?: string;
  status: string;
  referredAt?: Date;
  interviewEvents: IInterviewEvent[];
  offerDate?: Date;
  hireDate?: Date;
  resultReason?: string;
  notes?: string;
  ownerId?: mongoose.Types.ObjectId;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CandidateSubmissionSchema = new Schema<ICandidateSubmission>(
  {
    candidateId: { type: Schema.Types.ObjectId, ref: "Candidate", required: true, index: true },
    requisitionId: { type: Schema.Types.ObjectId, ref: "Requisition", required: true, index: true },
    matchScore: { type: Number, min: 0, max: 100 },
    matchRationale: { type: String, trim: true, maxlength: 2000 },
    matchMethod: { type: String, trim: true, maxlength: 200 },
    status: { type: String, enum: [...SUBMISSION_STATUSES], default: "Matched", index: true },
    referredAt: { type: Date },
    interviewEvents: {
      type: [
        {
          date: { type: Date, required: true },
          round: { type: String, trim: true, maxlength: 200 },
          result: { type: String, trim: true, maxlength: 500 },
        },
      ],
      default: [],
    },
    offerDate: { type: Date },
    hireDate: { type: Date },
    resultReason: { type: String, trim: true, maxlength: 1000 },
    notes: { type: String, trim: true, maxlength: 5000 },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);
CandidateSubmissionSchema.index({ candidateId: 1, requisitionId: 1 }, { unique: true });

// ---------------------------------------------------------------------------
// Task — one thing to do, in the "Today — what to do" list. A task can be
// a manual to-do or linked to a requisition / person / candidate.
// `status` is the source of truth; `done` is kept in sync for old code.
// completedAt records WHEN it was finished (never infer it from updatedAt).
// touchpointId links a follow-up task to the conversation that created it.
// ---------------------------------------------------------------------------
export interface ITask extends Document {
  title: string;
  description?: string;
  priority: string;
  dueDate?: Date;
  done: boolean;
  status: string;
  completedAt?: Date;
  assignedTo?: string;
  relatedType: string;
  relatedId?: mongoose.Types.ObjectId;
  relatedLabel?: string;
  touchpointId?: mongoose.Types.ObjectId;
  ownerId?: mongoose.Types.ObjectId;
  archivedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const TaskSchema = new Schema<ITask>(
  {
    title: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, trim: true, maxlength: 5000 },
    priority: { type: String, enum: [...TASK_PRIORITIES], default: "Medium" },
    dueDate: { type: Date, index: true },
    done: { type: Boolean, default: false },
    status: { type: String, enum: [...TASK_STATUSES], default: "Open", index: true },
    completedAt: { type: Date },
    assignedTo: { type: String, trim: true, maxlength: 200 },
    relatedType: { type: String, enum: [...TASK_RELATED_TYPES], default: "general" },
    relatedId: { type: Schema.Types.ObjectId },
    relatedLabel: { type: String, trim: true, maxlength: 300 },
    touchpointId: { type: Schema.Types.ObjectId, ref: "Touchpoint" },
    ownerId: { type: Schema.Types.ObjectId, ref: "User" },
    archivedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);
// Keep `done` and `status`/`completedAt` in sync whichever one is written.
// NOTE: findByIdAndUpdate bypasses save hooks, so the tasks API route
// performs the same sync explicitly on PUT — this hook covers .create()
// and .save() paths.
TaskSchema.pre("save", function (next) {
  const t = this as ITask;
  if (t.isNew) {
    // Creation: a caller that sets done=true (or status Done) gets both.
    if (t.done) t.status = "Done";
    if (t.status === "Done") {
      t.done = true;
      if (!t.completedAt) t.completedAt = new Date();
    }
    return next();
  }
  if (t.isModified("status")) {
    t.done = t.status === "Done";
    if (t.status === "Done" && !t.completedAt) t.completedAt = new Date();
    if (t.status !== "Done") t.completedAt = undefined;
  } else if (t.isModified("done")) {
    t.status = t.done ? "Done" : "Open";
    if (t.done && !t.completedAt) t.completedAt = new Date();
    if (!t.done) t.completedAt = undefined;
  }
  next();
});

// ---------------------------------------------------------------------------
// Activity — the structured, append-only audit/event log. Current record
// fields show the PRESENT state; Activity events preserve what happened
// in the past. Both are required. Never reconstruct history from the
// current stage or contact details.
//
// `action` is the human-readable summary (kept so the dashboard's activity
// feed keeps working). `eventType` is the stable machine-readable type.
// `occurredAt` is when the real-world activity happened (may differ from
// createdAt, which is when the system recorded it). `before`/`after` hold
// minimal change snapshots for edits. `requestId` makes writes idempotent:
// a retried request with the same requestId is logged only once.
// Activity records are never hard-deleted or silently edited. If a note
// was wrong, record a correction event instead.
// ---------------------------------------------------------------------------
export interface IActivity extends Document {
  action: string;
  eventType: string;
  entityType: string;
  entityId?: mongoose.Types.ObjectId;
  entityLabel?: string;
  relatedIds?: {
    companyId?: mongoose.Types.ObjectId;
    personId?: mongoose.Types.ObjectId;
    requisitionId?: mongoose.Types.ObjectId;
    candidateId?: mongoose.Types.ObjectId;
    submissionId?: mongoose.Types.ObjectId;
  };
  actorId?: mongoose.Types.ObjectId;
  actorName?: string;
  occurredAt: Date;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  requestId?: string;
  details?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ActivitySchema = new Schema<IActivity>(
  {
    action: { type: String, required: true, trim: true, maxlength: 500 },
    eventType: { type: String, enum: [...EVENT_TYPES], default: "record.updated", index: true },
    entityType: { type: String, trim: true, maxlength: 100 },
    entityId: { type: Schema.Types.ObjectId, index: true },
    entityLabel: { type: String, trim: true, maxlength: 300 },
    relatedIds: {
      companyId: { type: Schema.Types.ObjectId },
      personId: { type: Schema.Types.ObjectId },
      requisitionId: { type: Schema.Types.ObjectId },
      candidateId: { type: Schema.Types.ObjectId },
      submissionId: { type: Schema.Types.ObjectId },
    },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    actorName: { type: String, trim: true, maxlength: 200 },
    occurredAt: { type: Date, default: () => new Date(), index: true },
    before: { type: Schema.Types.Mixed },
    after: { type: Schema.Types.Mixed },
    metadata: { type: Schema.Types.Mixed },
    requestId: { type: String, trim: true, maxlength: 200 },
    details: { type: String, trim: true, maxlength: 5000 },
  },
  { timestamps: true }
);
ActivitySchema.index({ entityType: 1, entityId: 1 });
ActivitySchema.index({ requestId: 1 }, { unique: true, sparse: true });

// Re-use compiled models on hot reload (Next.js dev) instead of re-defining.
export const User: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>("User", UserSchema);
export const Session: Model<ISession> =
  mongoose.models.Session || mongoose.model<ISession>("Session", SessionSchema);
export const Company: Model<ICompany> =
  mongoose.models.Company || mongoose.model<ICompany>("Company", CompanySchema);
export const Requisition: Model<IRequisition> =
  mongoose.models.Requisition ||
  mongoose.model<IRequisition>("Requisition", RequisitionSchema);
export const Person: Model<IPerson> =
  mongoose.models.Person || mongoose.model<IPerson>("Person", PersonSchema);
export const Touchpoint: Model<ITouchpoint> =
  mongoose.models.Touchpoint ||
  mongoose.model<ITouchpoint>("Touchpoint", TouchpointSchema);
export const Candidate: Model<ICandidate> =
  mongoose.models.Candidate ||
  mongoose.model<ICandidate>("Candidate", CandidateSchema);
export const CandidateSubmission: Model<ICandidateSubmission> =
  mongoose.models.CandidateSubmission ||
  mongoose.model<ICandidateSubmission>("CandidateSubmission", CandidateSubmissionSchema);
export const Task: Model<ITask> =
  mongoose.models.Task || mongoose.model<ITask>("Task", TaskSchema);
export const Activity: Model<IActivity> =
  mongoose.models.Activity ||
  mongoose.model<IActivity>("Activity", ActivitySchema);

/** Is this string a valid MongoDB ObjectId? (Guards entityId casting.) */
export function isObjectIdString(v: unknown): v is string {
  return typeof v === "string" && mongoose.Types.ObjectId.isValid(v);
}

/**
 * Structured activity log. Returns the created event, or null when the
 * write failed. Failures are logged to the server console — they are
 * never swallowed silently — but they never block the user's real work.
 * When requestId is given and an event with that id already exists, the
 * duplicate is skipped (idempotency for double-clicks / retries).
 */
export async function logActivity(input: {
  action: string;
  eventType?: string;
  entityType?: string;
  entityId?: string | mongoose.Types.ObjectId;
  entityLabel?: string;
  relatedIds?: IActivity["relatedIds"];
  actorId?: string | mongoose.Types.ObjectId;
  actorName?: string;
  occurredAt?: Date;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  requestId?: string;
  details?: string;
}): Promise<IActivity | null> {
  try {
    if (input.requestId) {
      const existing = await Activity.findOne({ requestId: input.requestId }).lean();
      if (existing) return existing as unknown as IActivity;
    }
    const doc: Record<string, unknown> = {
      action: input.action,
      eventType: input.eventType || "record.updated",
      entityType: input.entityType,
      entityLabel: input.entityLabel,
      relatedIds: input.relatedIds,
      actorName: input.actorName,
      occurredAt: input.occurredAt || new Date(),
      before: input.before,
      after: input.after,
      metadata: input.metadata,
      requestId: input.requestId,
      details: input.details,
    };
    if (input.entityId && isObjectIdString(String(input.entityId))) {
      doc.entityId = new mongoose.Types.ObjectId(String(input.entityId));
    } else if (input.entityId instanceof mongoose.Types.ObjectId) {
      doc.entityId = input.entityId;
    }
    if (input.actorId) {
      doc.actorId = new mongoose.Types.ObjectId(String(input.actorId));
    }
    return await Activity.create(doc);
  } catch (e) {
    // Phase 1 rule: audit-write failures are visible, never silent.
    console.error("[Activity] failed to write event:", e);
    return null;
  }
}
