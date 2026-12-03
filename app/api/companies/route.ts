import { NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Candidate } from "@/lib/models";

export const dynamic = "force-dynamic";

// Company / Partner profile — grouped by company from live data.
// No separate Company collection: a company is the sum of its requisitions,
// contacts and placements, so it can never go stale.
export async function GET() {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const [reqs, people, candidates] = await Promise.all([
      Requisition.find({}).sort({ updatedAt: -1 }).lean(),
      Person.find({}).sort({ updatedAt: -1 }).lean(),
      Candidate.find({}).lean(),
    ]);
    const names = [...new Set([...reqs.map((r) => r.company), ...people.map((p) => p.company)])].sort();
    const companies = names.map((company) => {
      const requisitionList = reqs.filter((r) => r.company === company);
      const contacts = people.filter((p) => p.company === company);
      const placed = candidates.filter(
        (c) => c.status === "Placed" && c.requisitionId && requisitionList.some((r) => String(r._id) === String(c.requisitionId))
      ).length;
      const activePartners = contacts.filter((p) =>
        ["Connected", "Active Partner"].includes(p.connectionStatus)
      ).length;
      const latestActivity = [requisitionList[0]?.updatedAt, contacts[0]?.updatedAt]
        .filter(Boolean)
        .sort()
        .reverse()[0];
      return {
        company,
        requisitions: requisitionList.length,
        people: contacts.length,
        candidates: candidates.filter(
          (c) => c.requisitionId && requisitionList.some((r) => String(r._id) === String(c.requisitionId))
        ).length,
        placed,
        activePartners,
        partnerStatus: activePartners > 0 ? "Active Partner" : "Dormant",
        latestActivity,
        contacts,
        requisitionList,
      };
    });
    return NextResponse.json({ configured: true, items: companies });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
