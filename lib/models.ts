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

export const TOUCHPOINT_TYPES = ["Email", "WhatsApp", "Phone Call"] as const;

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
// Touchpoint / FollowUp — one email, WhatsApp message or phone call to a
// contact, with the date of the next follow-up you owe them.
// ---------------------------------------------------------------------------
export interface ITouchpoint extends Document {
  requisitionId: mongoose.Types.ObjectId;
  personId?: mongoose.Types.ObjectId;
  type: string;
  date: Date;
  notes?: string;
  nextFollowUpDate?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const TouchpointSchema = new Schema<ITouchpoint>(
  {
    requisitionId: {
      type: Schema.Types.ObjectId,
      ref: "Requisition",
      required: true,
      index: true,
    },
    personId: { type: Schema.Types.ObjectId, ref: "Person" },
    type: { type: String, enum: [...TOUCHPOINT_TYPES], required: true },
    date: { type: Date, default: () => new Date() },
    notes: { type: String, trim: true },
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
