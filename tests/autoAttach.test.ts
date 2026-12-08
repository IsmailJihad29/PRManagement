import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { startTestDb, stopTestDb, clearDb } from "./helpers";
import { Company, Person, Requisition } from "@/lib/models";
import { findOrCreateCompany } from "@/lib/company";
import { attachExistingPerson, attachPersonToOpenRequisition } from "@/lib/autoAttach";

describe("auto-attach — safe linking, never a blind pick", () => {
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

  async function makeCompany(name: string) {
    const { company } = await findOrCreateCompany(name);
    return company;
  }

  async function makeRequisition(company: string, companyId: unknown, role = "Developer") {
    return Requisition.create({ company, companyId, role, source: "Other" });
  }

  async function makePerson(
    name: string,
    company: string,
    companyId: unknown,
    connectionStatus = "Connecting",
  ) {
    return Person.create({ name, company, companyId, connectionStatus });
  }

  it("attachExistingPerson attaches the single eligible contact", async () => {
    const company = await makeCompany("Acme Ltd");
    expect(company.normalizedName).toBe("acme ltd");
    const req = await makeRequisition("Acme Ltd", company._id);
    const person = await makePerson("Ayesha Khan", "Acme Ltd", company._id, "Connecting");

    const result = await attachExistingPerson("Acme Ltd", String(req._id), {
      companyId: String(company._id),
    });

    expect(result.attachedId).toBe(String(person._id));
    expect(result.ambiguous).toBe(false);
    const reloaded = await Person.findById(person._id).lean();
    expect(String(reloaded!.requisitionId)).toBe(String(req._id));
  });

  it("several eligible contacts → ambiguous, NEITHER gets attached", async () => {
    const company = await makeCompany("Beta Corp");
    const req = await makeRequisition("Beta Corp", company._id);
    const p1 = await makePerson("First Contact", "Beta Corp", company._id, "Connecting");
    const p2 = await makePerson("Second Contact", "Beta Corp", company._id, "Connected");

    const result = await attachExistingPerson("Beta Corp", String(req._id), {
      companyId: String(company._id),
    });

    expect(result).toEqual({ attachedId: null, ambiguous: true, candidates: expect.any(Array) });
    expect(result.candidates).toHaveLength(2);
    for (const p of [p1, p2]) {
      const reloaded = await Person.findById(p._id).lean();
      expect(reloaded!.requisitionId).toBeUndefined();
    }
  });

  it("no eligible contacts → not ambiguous, empty candidates", async () => {
    const company = await makeCompany("Gamma LLC");
    const req = await makeRequisition("Gamma LLC", company._id);

    const result = await attachExistingPerson("Gamma LLC", String(req._id), {
      companyId: String(company._id),
    });

    expect(result).toEqual({ attachedId: null, candidates: [], ambiguous: false });
  });

  it("a Dormant contact only → NOT attached", async () => {
    const company = await makeCompany("Delta Inc");
    const req = await makeRequisition("Delta Inc", company._id);
    const dormant = await makePerson("Old Contact", "Delta Inc", company._id, "Dormant");

    const result = await attachExistingPerson("Delta Inc", String(req._id), {
      companyId: String(company._id),
    });

    expect(result.attachedId).toBeNull();
    expect(result.ambiguous).toBe(false);
    expect(result.candidates).toHaveLength(0);
    const reloaded = await Person.findById(dormant._id).lean();
    expect(reloaded!.requisitionId).toBeUndefined();
  });

  it("attachPersonToOpenRequisition links when exactly one open requisition exists", async () => {
    const company = await makeCompany("Epsilon Co");
    const req = await makeRequisition("Epsilon Co", company._id, "Backend Developer");
    const person = await makePerson("New Contact", "Epsilon Co", company._id, "Connecting");

    const result = await attachPersonToOpenRequisition(String(person._id), "Epsilon Co", {
      companyId: String(company._id),
    });

    expect(result.requisitionId).toBe(String(req._id));
    expect(result.ambiguous).toBe(false);
    const reloaded = await Person.findById(person._id).lean();
    expect(String(reloaded!.requisitionId)).toBe(String(req._id));
  });

  it("attachPersonToOpenRequisition with two open requisitions → ambiguous, no link", async () => {
    const company = await makeCompany("Zeta Group");
    await makeRequisition("Zeta Group", company._id, "Frontend Developer");
    await makeRequisition("Zeta Group", company._id, "QA Engineer");
    const person = await makePerson("Unlinked Contact", "Zeta Group", company._id, "Connecting");

    const result = await attachPersonToOpenRequisition(String(person._id), "Zeta Group", {
      companyId: String(company._id),
    });

    expect(result.requisitionId).toBeNull();
    expect(result.ambiguous).toBe(true);
    expect(result.candidates).toHaveLength(2);
    const reloaded = await Person.findById(person._id).lean();
    expect(reloaded!.requisitionId).toBeUndefined();
  });
});
