import { NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate } from "@/lib/models";
import { REQUISITION_STAGES } from "@/lib/models";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const [byStageAgg, totalPeople, totalCandidates, placed, followUps] = await Promise.all([
      Requisition.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Person.countDocuments(),
      Candidate.countDocuments(),
      Candidate.countDocuments({ status: "Placed" }),
      Touchpoint.find({ nextFollowUpDate: { $exists: true, $ne: null } }).lean(),
    ]);
    const byStage: Record<string, number> = Object.fromEntries(REQUISITION_STAGES.map((s) => [s, 0]));
    let total = 0;
    for (const row of byStageAgg as { _id: string; count: number }[]) {
      byStage[row._id] = row.count;
      total += row.count;
    }
    const due = followUps.filter((t) => t.nextFollowUpDate && new Date(t.nextFollowUpDate) <= new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const overdue = followUps.filter((t) => t.nextFollowUpDate && new Date(t.nextFollowUpDate) < startOfToday);
    const activePartners = await Person.countDocuments({ connectionStatus: { $in: ["Connected", "Active Partner"] } });
    return NextResponse.json({
      configured: true,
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
    return NextResponse.json({ configured: true, error: String(e) }, { status: 500 });
  }
}
