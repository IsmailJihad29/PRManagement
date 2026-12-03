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

export const TOUCHPOINT_TYPES = ["Email", "WhatsApp", "Phone Call", "Meeting"] as const;

export const REPLY_STATUSES = ["Waiting for reply", "Replied", "No reply yet"] as const;

export const TASK_PRIORITIES = ["Low", "Medium", "High"] as const;

export const TASK_RELATED_TYPES = ["requisition", "person", "candidate", "general"] as const;

export const CANDIDATE_STATUSES = [
  "Shortlisted",
  "Sent as Referral",
  "Placed",
  "Rejected",
] as const;

export const PRIORITIES = ["Low", "Medium", "High"] as const;

// ---------------------------------------------------------------------------
// Requisition — one hiring need collected from a company.
// A requisition is what you collect first; the contact person is found next.
// ---------------------------------------------------------------------------
export interface IRequisition extends Document {
  company: string;
  role: string;
  source: string;
  sourceLink?: string;
  headcount: number;
  skills: string[];
  budget?: string;
  location?: string;
  priority: string;
  receivedDate: Date;
  status: string;
  notes?: string;
  // Step-by-step flow + team polish (all optional — old records still work).
  tags: string[];
  assignedTo?: string;
  deadline?: Date;
  createdBy?: string;
  stageUpdatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const RequisitionSchema = new Schema<IRequisition>(
  {
    company: { type: String, required: true, trim: true },
    role: { type: String, required: true, trim: true },
    source: { type: String, enum: [...SOURCES], default: "Other" },
    sourceLink: { type: String, trim: true },
    headcount: { type: Number, default: 1, min: 1 },
    skills: { type: [String], default: [] },
    budget: { type: String, trim: true },
    location: { type: String, trim: true },
    priority: { type: String, enum: [...PRIORITIES], default: "Medium" },
    receivedDate: { type: Date, default: () => new Date() },
    status: { type: String, enum: [...REQUISITION_STAGES], default: "New" },
    notes: { type: String, trim: true },
    tags: { type: [String], default: [] },
    assignedTo: { type: String, trim: true },
    deadline: { type: Date },
    createdBy: { type: String, trim: true },
    stageUpdatedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true }
);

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
  email?: string;
  phone?: string;
  whatsapp?: string;
  linkedin?: string;
  connectionStatus: string;
  notes?: string;
  requisitionId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const PersonSchema = new Schema<IPerson>(
  {
    name: { type: String, required: true, trim: true },
    role: { type: String, trim: true },
    company: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true },
    whatsapp: { type: String, trim: true },
    linkedin: { type: String, trim: true },
    connectionStatus: {
      type: String,
      enum: [...CONNECTION_STATUSES],
      default: "To Find",
    },
    notes: { type: String, trim: true },
    requisitionId: { type: Schema.Types.ObjectId, ref: "Requisition" },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Touchpoint / Communication note — one email, WhatsApp message, phone call
// or meeting with a contact. This is the communication timeline: who you
// spoke to, what they said / promised, what the next step is, and when the
// next follow-up is due. A note may belong to a requisition, to a person,
// or to both (requisitionId is optional so a person-level note works).
// ---------------------------------------------------------------------------
export interface ITouchpoint extends Document {
  requisitionId?: mongoose.Types.ObjectId;
  personId?: mongoose.Types.ObjectId;
  type: string;
  date: Date;
  notes?: string;
  outcome?: string;
  nextStep?: string;
  replyStatus: string;
  nextFollowUpDate?: Date;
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
    personId: { type: Schema.Types.ObjectId, ref: "Person" },
    type: { type: String, enum: [...TOUCHPOINT_TYPES], required: true },
    date: { type: Date, default: () => new Date() },
    notes: { type: String, trim: true },
    outcome: { type: String, trim: true },
    nextStep: { type: String, trim: true },
    replyStatus: {
      type: String,
      enum: [...REPLY_STATUSES],
      default: "Waiting for reply",
    },
    nextFollowUpDate: { type: Date },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Candidate — a person shortlisted for a requisition and sent as a referral.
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
  createdAt: Date;
  updatedAt: Date;
}

const CandidateSchema = new Schema<ICandidate>(
  {
    name: { type: String, required: true, trim: true },
    role: { type: String, trim: true },
    skills: { type: [String], default: [] },
    experienceYears: { type: Number, min: 0 },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    linkedin: { type: String, trim: true },
    resumeLink: { type: String, trim: true },
    status: { type: String, enum: [...CANDIDATE_STATUSES], default: "Shortlisted" },
    requisitionId: { type: Schema.Types.ObjectId, ref: "Requisition" },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// Task — one thing to do, in the "Today — what to do" list. A task can be
// a manual to-do or linked to a requisition / person / candidate.
// ---------------------------------------------------------------------------
export interface ITask extends Document {
  title: string;
  description?: string;
  priority: string;
  dueDate?: Date;
  done: boolean;
  assignedTo?: string;
  relatedType: string;
  relatedId?: mongoose.Types.ObjectId;
  relatedLabel?: string;
  createdAt: Date;
  updatedAt: Date;
}

const TaskSchema = new Schema<ITask>(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    priority: { type: String, enum: [...TASK_PRIORITIES], default: "Medium" },
    dueDate: { type: Date },
    done: { type: Boolean, default: false },
    assignedTo: { type: String, trim: true },
    relatedType: { type: String, enum: [...TASK_RELATED_TYPES], default: "general" },
    relatedId: { type: Schema.Types.ObjectId },
    relatedLabel: { type: String, trim: true },
  },
  { timestamps: true }
);

// ---------------------------------------------------------------------------
// ActivityLog — a simple audit trail: who did what, when. Written by the
// API routes on stage moves, new notes, new tasks and new records.
// ---------------------------------------------------------------------------
export interface IActivity extends Document {
  action: string;
  entityType: string;
  entityId?: string;
  entityLabel?: string;
  actor?: string;
  details?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ActivitySchema = new Schema<IActivity>(
  {
    action: { type: String, required: true, trim: true },
    entityType: { type: String, trim: true },
    entityId: { type: String, trim: true },
    entityLabel: { type: String, trim: true },
    actor: { type: String, trim: true },
    details: { type: String, trim: true },
  },
  { timestamps: true }
);

// Re-use compiled models on hot reload (Next.js dev) instead of re-defining.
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
export const Task: Model<ITask> =
  mongoose.models.Task || mongoose.model<ITask>("Task", TaskSchema);
export const Activity: Model<IActivity> =
  mongoose.models.Activity ||
  mongoose.model<IActivity>("Activity", ActivitySchema);

/** Best-effort activity log — never blocks the main write if it fails. */
export async function logActivity(input: {
  action: string;
  entityType?: string;
  entityId?: string;
  entityLabel?: string;
  actor?: string;
  details?: string;
}) {
  try {
    await Activity.create(input);
  } catch {
    // Activity logging must never break the user's real work.
  }
}
