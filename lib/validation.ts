import { z } from "zod";
import {
  CANDIDATE_STATUSES,
  CONNECTION_STATUSES,
  PRIORITIES,
  REPLY_STATUSES,
  REQUISITION_STAGES,
  ROLES,
  SOURCES,
  SUBMISSION_STATUSES,
  TASK_PRIORITIES,
  TASK_RELATED_TYPES,
  TASK_STATUSES,
  TOUCHPOINT_DIRECTIONS,
  TOUCHPOINT_TYPES,
} from "./models";

/**
 * Zod validation for every API write. Rules:
 * - Unknown keys are STRIPPED (zod default), so a client can never smuggle
 *   createdAt / stageUpdatedAt / passwordHash / role / archivedAt through.
 * - Strings have max lengths; emails are format-checked; enums are enforced.
 * - Empty strings become undefined (the forms send "" for "not set").
 * - .strict() is NOT used: the dashboard still sends _id/createdAt in
 *   some payloads; stripping keeps those harmless instead of breaking saves.
 */
const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);

const str = (max: number) => z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());
const reqStr = (max: number) => z.string().trim().min(1).max(max);
const email = z.preprocess(
  emptyToUndefined,
  z.string().trim().toLowerCase().email("Enter a valid email address.").max(200).optional()
);
const dateField = z.preprocess(
  emptyToUndefined,
  z
    .union([z.string(), z.date()])
    .transform((v) => new Date(v as string | Date))
    .refine((d) => !Number.isNaN(d.getTime()), "Invalid date.")
    .optional()
);
const stringList = z.preprocess((v) => {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
  return undefined;
}, z.array(z.string().max(100)).max(100).optional());
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid id.");

const requisitionBase = z.object({
  company: reqStr(200),
  role: reqStr(200),
  source: z.enum(SOURCES).optional(),
  sourceLink: str(1000),
  headcount: z.number().int().min(1).max(10000).optional(),
  skills: stringList,
  budget: str(200),
  salaryMin: z.number().min(0).max(1_000_000_000).optional(),
  salaryMax: z.number().min(0).max(1_000_000_000).optional(),
  location: str(200),
  priority: z.enum(PRIORITIES).optional(),
  receivedDate: dateField,
  collectedAt: dateField,
  status: z.enum(REQUISITION_STAGES).optional(),
  closeReason: str(1000),
  notes: str(5000),
  tags: stringList,
  assignedTo: str(200),
  deadline: dateField,
  createdBy: str(200),
});

const salaryRefine = (
  d: { salaryMin?: number; salaryMax?: number },
  ctx: z.RefinementCtx
) => {
  if (d.salaryMin !== undefined && d.salaryMax !== undefined && d.salaryMin > d.salaryMax) {
    ctx.addIssue({
      code: "custom",
      message: "salaryMin must be less than or equal to salaryMax.",
      path: ["salaryMax"],
    });
  }
};

export const requisitionCreateSchema = requisitionBase.superRefine(salaryRefine);

// NOTE: the "Closed requires a close reason" rule is enforced in the route
// handlers, not here — it needs the existing record (a requisition that
// already has a closeReason can be closed without sending it again).
export const requisitionUpdateSchema = requisitionBase.partial().superRefine(salaryRefine);

export const personCreateSchema = z.object({
  name: reqStr(200),
  role: str(200),
  company: reqStr(200),
  companyId: objectId.optional(),
  email,
  phone: str(50),
  whatsapp: str(50),
  linkedin: str(500),
  connectionStatus: z.enum(CONNECTION_STATUSES).optional(),
  preferredChannel: str(50),
  notes: str(5000),
  requisitionId: objectId.optional(),
});

export const personUpdateSchema = personCreateSchema.partial();

export const touchpointCreateSchema = z.object({
  requisitionId: objectId.optional(),
  personId: objectId.optional(),
  companyId: objectId.optional(),
  type: z.enum(TOUCHPOINT_TYPES),
  direction: z.enum(TOUCHPOINT_DIRECTIONS).optional(),
  date: dateField,
  occurredAt: dateField,
  notes: str(10000),
  outcome: str(500),
  nextStep: str(1000),
  replyStatus: z.enum(REPLY_STATUSES).optional(),
  nextFollowUpDate: dateField,
});

export const touchpointUpdateSchema = touchpointCreateSchema.partial();

export const candidateCreateSchema = z.object({
  name: reqStr(200),
  role: str(200),
  skills: stringList,
  experienceYears: z.number().min(0).max(100).optional(),
  phone: str(50),
  email,
  linkedin: str(500),
  resumeLink: str(1000),
  status: z.enum(CANDIDATE_STATUSES).optional(),
  requisitionId: objectId.optional(),
});

export const candidateUpdateSchema = candidateCreateSchema.partial();

export const submissionCreateSchema = z.object({
  candidateId: objectId,
  requisitionId: objectId,
  matchScore: z.number().min(0).max(100).optional(),
  matchRationale: str(2000),
  matchMethod: str(200),
  status: z.enum(SUBMISSION_STATUSES).optional(),
  referredAt: dateField,
  interviewEvents: z
    .array(
      z.object({
        date: z.union([z.string(), z.date()]).transform((v) => new Date(v as string | Date)),
        round: z.string().trim().max(200).optional(),
        result: z.string().trim().max(500).optional(),
      })
    )
    .max(50)
    .optional(),
  offerDate: dateField,
  hireDate: dateField,
  resultReason: str(1000),
  notes: str(5000),
});

export const submissionUpdateSchema = submissionCreateSchema
  .partial()
  .omit({ candidateId: true, requisitionId: true });

export const taskCreateSchema = z.object({
  title: reqStr(300),
  description: str(5000),
  priority: z.enum(TASK_PRIORITIES).optional(),
  dueDate: dateField,
  done: z.boolean().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  assignedTo: str(200),
  relatedType: z.enum(TASK_RELATED_TYPES).optional(),
  relatedId: objectId.optional(),
  relatedLabel: str(300),
  touchpointId: objectId.optional(),
});

export const taskUpdateSchema = taskCreateSchema.partial();

export const companyCreateSchema = z.object({
  name: reqStr(200),
  website: str(500),
  industry: str(200),
  location: str(200),
  source: str(200),
  relationshipStatus: z.enum(["New", "Active Partner", "Dormant", "Not a fit"]).optional(),
  notes: str(5000),
});

export const companyUpdateSchema = companyCreateSchema.partial();

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required.").max(200),
});

export const setupSchema = z.object({
  name: reqStr(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

export const adminCreateUserSchema = z.object({
  name: reqStr(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  role: z.enum(ROLES),
});

export const adminUpdateUserSchema = z.object({
  role: z.enum(ROLES).optional(),
  isActive: z.boolean().optional(),
});

export const importSchema = z.object({
  kind: z.enum(["requisitions", "people"]),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
});

/** Turn a zod safeParse failure into a short, safe client message. */
export function zodIssues(error: z.ZodError): { field: string; message: string }[] {
  return error.issues.map((i) => ({
    field: i.path.join(".") || "input",
    message: i.message,
  }));
}

/** Parse JSON body safely — returns null when the body is not valid JSON. */
export async function parseJsonBody(req: Request): Promise<unknown | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}
