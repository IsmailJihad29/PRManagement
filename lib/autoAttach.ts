import mongoose from "mongoose";
import { Person, Requisition } from "./models";

/**
 * Company matching is case-insensitive and ignores leading/trailing
 * spaces, so "BJIT", "bjit" and " BJIT " are all the same company.
 * Used by the auto-attach logic in both directions.
 */
export function companyNameRegex(name: string): RegExp {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}$`, "i");
}

/**
 * Direction 1 — a new requisition arrives: if a person for the same
 * company already exists and is not yet linked to any requisition,
 * link them to this new requisition so the detail view shows the
 * contact person as already attached (and the requisition leaves the
 * "needs a contact person" list).
 * Returns the attached person's id, or null if there was nobody to attach.
 */
export async function attachExistingPerson(
  company: string,
  requisitionId: string
): Promise<string | null> {
  const person = await Person.findOne({
    company: companyNameRegex(company),
    requisitionId: { $exists: false },
  }).sort({ updatedAt: -1 });
  if (!person) return null;
  person.set("requisitionId", new mongoose.Types.ObjectId(requisitionId));
  await person.save();
  return String(person._id);
}

/**
 * Direction 2 — a new person arrives: if the same company already has
 * requisitions with no contact person attached yet, link this person
 * to the most recent one. (A person has a single requisitionId, so
 * other requisitions of the same company still show this person
 * through the company match in the detail view and the needs-contact
 * check.)
 * Returns the linked requisition's id, or null.
 */
export async function attachPersonToOpenRequisition(
  personId: string,
  company: string
): Promise<string | null> {
  const reqs = await Requisition.find({ company: companyNameRegex(company) })
    .sort({ updatedAt: -1 })
    .lean();
  for (const r of reqs) {
    const alreadyHasPerson = await Person.exists({ requisitionId: r._id });
    if (alreadyHasPerson) continue;
    await Person.findByIdAndUpdate(personId, {
      requisitionId: new mongoose.Types.ObjectId(String(r._id)),
    });
    return String(r._id);
  }
  return null;
}

/** True when a requisition already has a contact person — either linked
 *  directly (requisitionId) or by company match. Kept in one place so
 *  the banner and the detail view can never disagree. */
export async function requisitionHasContact(
  requisitionId: string,
  company: string
): Promise<boolean> {
  const direct = await Person.exists({ requisitionId });
  if (direct) return true;
  const byCompany = await Person.exists({ company: companyNameRegex(company) });
  return !!byCompany;
}
