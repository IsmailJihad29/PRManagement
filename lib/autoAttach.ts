import mongoose from "mongoose";
import { Person, Requisition, logActivity } from "./models";
import { normalizeCompanyName } from "./company";

/**
 * Company matching is case-insensitive and ignores leading/trailing
 * spaces, so "BJIT", "bjit" and " BJIT " are all the same company.
 * Used by the auto-attach logic in both directions.
 *
 * Phase 1 rule: matching prefers the stable companyId. The name regex is
 * only a fallback for records that have not been linked to a Company yet
 * (pre-migration data). New code should pass companyId whenever it has it.
 */
export function companyNameRegex(name: string): RegExp {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}$`, "i");
}

export type AttachActor = { id: string; name: string };

export type AttachResult =
  | { attachedId: string | null; candidates: { _id: string; name: string; company: string }[]; ambiguous: false }
  | { attachedId: null; candidates: { _id: string; name: string; company: string }[]; ambiguous: true };

/**
 * Eligible contacts for a company: people of that company who are not yet
 * linked to a requisition AND are not Dormant. Dormant contacts are never
 * auto-attached (Phase 1 safety rule). Matches by companyId first, then
 * by normalised company name for unlinked legacy records.
 */
export async function findEligibleContacts(
  companyName: string,
  companyId?: string
): Promise<{ _id: string; name: string; company: string; connectionStatus: string }[]> {
  const or: Record<string, unknown>[] = [];
  if (companyId && mongoose.Types.ObjectId.isValid(companyId)) {
    or.push({ companyId: new mongoose.Types.ObjectId(companyId) });
  }
  // Name fallback: match the stored company string exactly (case-insensitive)
  // OR any person whose company normalises to the same key.
  or.push({ company: companyNameRegex(companyName) });
  const people = await Person.find({
    $or: or,
    requisitionId: { $exists: false },
    archivedAt: null,
    connectionStatus: { $ne: "Dormant" },
  })
    .sort({ updatedAt: -1 })
    .lean();
  // The name regex above can over-match when companyId was given (a person
  // with the same name string but a different companyId). Keep only people
  // whose companyId matches, or who have no companyId and whose name matches.
  const wanted = normalizeCompanyName(companyName);
  return people
    .filter((p) => {
      if (companyId && p.companyId) return String(p.companyId) === companyId;
      if (companyId && !p.companyId) return normalizeCompanyName(p.company) === wanted;
      return true;
    })
    .map((p) => ({ _id: String(p._id), name: p.name, company: p.company, connectionStatus: p.connectionStatus }));
}

/**
 * Direction 1 — a new requisition arrives.
 * - Exactly ONE eligible contact → attach it and record which one.
 * - SEVERAL eligible contacts → attach NOTHING; return the candidates so
 *   the UI can ask the user to choose a primary contact. Never attach the
 *   first/most-recent match arbitrarily (blueprint §C4).
 * - None → leave the requisition unassigned.
 */
export async function attachExistingPerson(
  company: string,
  requisitionId: string,
  opts?: { companyId?: string; actor?: AttachActor }
): Promise<AttachResult> {
  const candidates = await findEligibleContacts(company, opts?.companyId);
  if (candidates.length === 0) return { attachedId: null, candidates: [], ambiguous: false };
  if (candidates.length > 1) return { attachedId: null, candidates, ambiguous: true };
  const personId = candidates[0]._id;
  await Person.findByIdAndUpdate(personId, {
    requisitionId: new mongoose.Types.ObjectId(requisitionId),
  });
  await logActivity({
    action: `Attached contact ${candidates[0].name} to requisition`,
    eventType: "person.attached",
    entityType: "person",
    entityId: personId,
    entityLabel: candidates[0].name,
    actorId: opts?.actor?.id,
    actorName: opts?.actor?.name,
    relatedIds: {
      personId: new mongoose.Types.ObjectId(personId),
      requisitionId: new mongoose.Types.ObjectId(requisitionId),
    },
  });
  return { attachedId: personId, candidates, ambiguous: false };
}

/**
 * Direction 2 — a new person arrives.
 * - Exactly ONE open requisition of the company (no contact yet) → link.
 * - SEVERAL open requisitions → link NOTHING; return them so the UI can ask.
 * - None → no link.
 * (A person has a single requisitionId, so other requisitions of the same
 * company still show this person through the company match in the detail
 * view and the needs-contact check.)
 */
export async function attachPersonToOpenRequisition(
  personId: string,
  company: string,
  opts?: { companyId?: string; actor?: AttachActor }
): Promise<{ requisitionId: string | null; candidates: { _id: string; role: string; company: string }[]; ambiguous: boolean }> {
  const or: Record<string, unknown>[] = [];
  if (opts?.companyId && mongoose.Types.ObjectId.isValid(opts.companyId)) {
    or.push({ companyId: new mongoose.Types.ObjectId(opts.companyId) });
  }
  or.push({ company: companyNameRegex(company) });
  const reqs = await Requisition.find({ $or: or, archivedAt: null })
    .sort({ updatedAt: -1 })
    .lean();
  const open: { _id: string; role: string; company: string }[] = [];
  for (const r of reqs) {
    const alreadyHasPerson = await Person.exists({ requisitionId: r._id, archivedAt: null });
    if (alreadyHasPerson) continue;
    open.push({ _id: String(r._id), role: r.role, company: r.company });
  }
  if (open.length === 0) return { requisitionId: null, candidates: [], ambiguous: false };
  if (open.length > 1) return { requisitionId: null, candidates: open, ambiguous: true };
  await Person.findByIdAndUpdate(personId, {
    requisitionId: new mongoose.Types.ObjectId(open[0]._id),
  });
  await logActivity({
    action: `Attached contact to requisition ${open[0].company} · ${open[0].role}`,
    eventType: "person.attached",
    entityType: "person",
    entityId: personId,
    actorId: opts?.actor?.id,
    actorName: opts?.actor?.name,
    relatedIds: {
      personId: new mongoose.Types.ObjectId(personId),
      requisitionId: new mongoose.Types.ObjectId(open[0]._id),
    },
  });
  return { requisitionId: open[0]._id, candidates: open, ambiguous: false };
}

/** True when a requisition already has a contact person — either linked
 *  directly (requisitionId) or by company match. Kept in one place so
 *  the banner and the detail view can never disagree. */
export async function requisitionHasContact(
  requisitionId: string,
  company: string,
  companyId?: string
): Promise<boolean> {
  const direct = await Person.exists({ requisitionId, archivedAt: null });
  if (direct) return true;
  if (companyId && mongoose.Types.ObjectId.isValid(companyId)) {
    const byCompanyId = await Person.exists({
      companyId: new mongoose.Types.ObjectId(companyId),
      archivedAt: null,
    });
    if (byCompanyId) return true;
  }
  const byCompany = await Person.exists({ company: companyNameRegex(company), archivedAt: null });
  return !!byCompany;
}
