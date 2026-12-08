import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate, notArchivedFilter } from "@/lib/models";
import { REQUISITION_STAGES } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import { isFollowUpDue, isFollowUpOverdue, mongooseError, ok, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const now = new Date();
    const live = notArchivedFilter();
    const [byStageAgg, totalPeople, totalCandidates, placed, followUps] = await Promise.all([
      Requisition.aggregate([
        { $match: live },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      Person.countDocuments(live),
      Candidate.countDocuments(live),
      Candidate.countDocuments({ ...live, status: "Placed" }),
      Touchpoint.find({ ...live, nextFollowUpDate: { $exists: true, $ne: null } }).lean(),
    ]);
    const byStage: Record<string, number> = Object.fromEntries(REQUISITION_STAGES.map((s) => [s, 0]));
    let total = 0;
    for (const row of byStageAgg as { _id: string; count: number }[]) {
      byStage[row._id] = row.count;
      total += row.count;
    }
    // ONE follow-up definition, shared with /api/reports (see lib/http.ts):
    // "due" = [start of today, now + 24h); overdue is counted separately.
    const due = followUps.filter((t) => isFollowUpDue(t.nextFollowUpDate, now));
    const overdue = followUps.filter((t) => isFollowUpOverdue(t.nextFollowUpDate, now));
    const activePartners = await Person.countDocuments({
      ...live,
      connectionStatus: { $in: ["Connected", "Active Partner"] },
    });
    return ok({
      stats: {
        totalRequisitions: total,
        booked: byStage.Booked || 0,
        inFollowUp: (byStage.Contacting || 0) + (byStage.Booked || 0),
        referred: byStage.Referred || 0,
        activePartners,
        followUpsDue: due.length,
        followUpsOverdue: overdue.length,
        totalPeople,
        totalCandidates,
        placed,
        byStage,
      },
    });
  } catch (e) {
    return mongooseError(e, "GET /api/stats");
  }
}
