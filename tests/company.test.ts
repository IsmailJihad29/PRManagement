import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startTestDb, stopTestDb, clearDb } from "./helpers";
import { normalizeCompanyName, findOrCreateCompany, findNearDuplicateCompanies } from "@/lib/company";
import { Company } from "@/lib/models";

// Every distinct company string in the verified Phase 0 backup, and the
// normalised key the migration script's copy of normalizeCompanyName must
// produce for it. The backup lives outside this repo at
// ~/workspace/backups/2026-12-08-phase0/ (requisitions.json + people.json).
const BACKUP_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "backups",
  "2026-12-08-phase0",
);

const EXPECTED_NORMALIZED: Record<string, string> = {
  "Strativ AB": "strativ ab",
  "ReachSavvy Solutions Limited": "reachsavvy solutions limited",
  "ZeroSoft": "zerosoft",
  "CSI Smart Tech": "csi smart tech",
  "Nexbild": "nexbild",
  "DataSoft Systems Bangladesh Limited": "datasoft systems bangladesh limited",
  "Mugnee Multiple Limited": "mugnee multiple limited",
  "Unova": "unova",
  "Mentors": "mentors",
  "Merito": "merito",
  "BJIT": "bjit",
  "US-Bangla Airlines": "us bangla airlines",
};

async function backupCompanyNames(): Promise<string[]> {
  const names = new Set<string>();
  for (const file of ["requisitions.json", "people.json"]) {
    const parsed = JSON.parse(await readFile(path.join(BACKUP_DIR, file), "utf8"));
    for (const item of parsed.items) {
      if (typeof item.company === "string" && item.company.trim()) {
        names.add(item.company);
      }
    }
  }
  return [...names];
}

describe("company — normalization & resolution", () => {
  let mongod: Awaited<ReturnType<typeof startTestDb>>["mongod"];

  beforeAll(async () => {
    ({ mongod } = await startTestDb());
  });

  afterAll(async () => {
    await stopTestDb(mongod);
  });

  beforeEach(async () => {
    await clearDb();
  });

  it('normalizeCompanyName: "US-Bangla Airlines" → "us bangla airlines"', () => {
    expect(normalizeCompanyName("US-Bangla Airlines")).toBe("us bangla airlines");
  });

  it('normalizeCompanyName: "  ZeroSoft 26! " → "zerosoft 26"', () => {
    expect(normalizeCompanyName("  ZeroSoft 26! ")).toBe("zerosoft 26");
  });

  it('normalizeCompanyName: "BJIT" and "bjit" normalize identically', () => {
    expect(normalizeCompanyName("BJIT")).toBe("bjit");
    expect(normalizeCompanyName("bjit")).toBe("bjit");
    expect(normalizeCompanyName("BJIT")).toBe(normalizeCompanyName("bjit"));
  });

  it("findOrCreateCompany creates a Company with normalizedName", async () => {
    const { company, created, nearDuplicates } = await findOrCreateCompany("BJIT");
    expect(created).toBe(true);
    expect(company.name).toBe("BJIT");
    expect(company.normalizedName).toBe("bjit");
    expect(nearDuplicates).toEqual([]);
    expect(await Company.countDocuments()).toBe(1);
  });

  it("findOrCreateCompany with a different case returns the SAME company (no duplicate)", async () => {
    const first = await findOrCreateCompany("BJIT");
    expect(first.created).toBe(true);
    const second = await findOrCreateCompany("bjit");
    expect(second.created).toBe(false);
    expect(String(second.company._id)).toBe(String(first.company._id));
    expect(await Company.countDocuments()).toBe(1);
  });

  it("findOrCreateCompany warns on a near-duplicate name", async () => {
    // "ZeroSoft" exists; "Zero Soft" differs by one inserted space
    // (Levenshtein distance 1, within the <= 3 warning threshold).
    await findOrCreateCompany("ZeroSoft");
    const result = await findOrCreateCompany("Zero Soft");
    expect(result.created).toBe(true);
    expect(result.nearDuplicates.length).toBeGreaterThan(0);
    expect(result.nearDuplicates[0].name).toBe("ZeroSoft");
    // The warning never merges: both companies still exist separately.
    expect(await Company.countDocuments()).toBe(2);
  });

  it("findNearDuplicateCompanies finds a near-duplicate directly", async () => {
    await findOrCreateCompany("ZeroSoft 26");
    const dups = await findNearDuplicateCompanies("Zero Soft 26");
    expect(dups.length).toBeGreaterThan(0);
    expect(dups[0].name).toBe("ZeroSoft 26");
  });

  it('NOTE: "ZeroSoft" vs "Zero Soft 26" does NOT warn (Levenshtein distance 4 > 3 threshold)', async () => {
    // Documenting the threshold rather than asserting a warning the code
    // cannot produce: "zerosoft" -> "zero soft 26" needs 4 insertions
    // (a space, then " 26"), so it is outside the <= 3 rule in
    // lib/company.ts. If the threshold is ever raised, this test should
    // be updated to expect a warning instead.
    await findOrCreateCompany("ZeroSoft");
    const dups = await findNearDuplicateCompanies("Zero Soft 26");
    expect(dups).toEqual([]);
  });

  it("backup company names all normalize to their expected lowercase, punctuation-collapsed form", async () => {
    const names = await backupCompanyNames();
    // The backup must contain exactly the 12 requisition companies
    // (the 3 people companies are a subset of the same 12).
    expect(names).toHaveLength(12);
    for (const name of names) {
      expect(EXPECTED_NORMALIZED[name], `no expected value recorded for "${name}"`).toBeDefined();
      expect(normalizeCompanyName(name)).toBe(EXPECTED_NORMALIZED[name]);
    }
    // All 12 normalised keys are distinct — the migration creates one
    // Company per key, so this is what "companiesCreated: 12" rests on.
    const normalized = names.map(normalizeCompanyName);
    expect(new Set(normalized).size).toBe(12);
  });
});
