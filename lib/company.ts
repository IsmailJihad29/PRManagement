import mongoose from "mongoose";
import { Company, logActivity, type ICompany } from "./models";

/**
 * Company identity — the duplicate-detection key.
 * "US-Bangla Airlines", "us-bangla airlines" and "US Bangla Airlines!"
 * all normalise to "us bangla airlines". Lowercase, trim, collapse every
 * run of non-letters/non-digits to a single space.
 */
export function normalizeCompanyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Small edit distance (Levenshtein) for near-duplicate warnings. */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = cur;
  }
  return prev[n];
}

export type NearDuplicate = { _id: string; name: string; normalizedName: string };

/**
 * Find companies that LOOK like the given name but normalise differently —
 * e.g. "ZeroSoft" vs "Zero Soft 26". These are warnings only: the caller
 * decides, the system never silently merges.
 */
export async function findNearDuplicateCompanies(name: string): Promise<NearDuplicate[]> {
  const normalized = normalizeCompanyName(name);
  if (!normalized) return [];
  const all = await Company.find({ archivedAt: null }).select("name normalizedName").lean();
  const firstWord = normalized.split(" ")[0];
  return all
    .filter((c) => {
      if (c.normalizedName === normalized) return false;
      if (!c.normalizedName.startsWith(firstWord)) return false;
      return levenshtein(c.normalizedName, normalized) <= 3;
    })
    .map((c) => ({ _id: String(c._id), name: c.name, normalizedName: c.normalizedName }));
}

export type ResolveResult = {
  company: ICompany;
  created: boolean;
  nearDuplicates: NearDuplicate[];
};

/**
 * Resolve a company name string to a Company record: find by
 * normalizedName, or create it (name as typed, normalised key stored).
 * Never merges, never renames an existing company. Returns whether the
 * record was just created plus any near-duplicate warnings.
 */
export async function findOrCreateCompany(
  name: string,
  actor?: { id: string; name: string }
): Promise<ResolveResult> {
  const trimmed = name.trim();
  const normalized = normalizeCompanyName(trimmed);
  const existing = await Company.findOne({ normalizedName: normalized });
  if (existing) {
    return { company: existing, created: false, nearDuplicates: [] };
  }
  const nearDuplicates = await findNearDuplicateCompanies(trimmed);
  const company = await Company.create({
    name: trimmed,
    normalizedName: normalized,
    source: "Manual",
    ownerId: actor?.id ? new mongoose.Types.ObjectId(actor.id) : undefined,
  });
  await logActivity({
    action: `Added company ${trimmed}`,
    eventType: "company.created",
    entityType: "company",
    entityId: String(company._id),
    entityLabel: trimmed,
    actorId: actor?.id,
    actorName: actor?.name,
    relatedIds: { companyId: company._id as mongoose.Types.ObjectId },
  });
  return { company, created: true, nearDuplicates };
}

/**
 * Attach a companyId to a requisition/person document's company string.
 * Used by the migration and by create routes (see resolveCompanyForRecord).
 */
export async function resolveCompanyForRecord(
  companyName: string,
  actor?: { id: string; name: string }
): Promise<{ companyId: mongoose.Types.ObjectId; created: boolean; nearDuplicates: NearDuplicate[] }> {
  const r = await findOrCreateCompany(companyName, actor);
  return {
    companyId: r.company._id as mongoose.Types.ObjectId,
    created: r.created,
    nearDuplicates: r.nearDuplicates,
  };
}
