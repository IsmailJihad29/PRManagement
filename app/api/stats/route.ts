import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate, CandidateSubmission, notArchivedFilter } from "@/lib/models";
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
    const [byStageAgg, totalPeople, totalCandidates, placed, followUps, shortlistingCandidates, referredCandidates, visits] = await Promise.all([
      Requisition.aggregate([
        { $match: live },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      Person.countDocuments(live),
      Candidate.countDocuments(live),
      Candidate.countDocuments({ ...live, status: "Placed" }),
      Touchpoint.find({ ...live, nextFollowUpDate: { $exists: true, $ne: null } }).lean(),
      Candidate.countDocuments({ ...live, status: "Shortlisted" }),
      Candidate.countDocuments({ ...live, status: "Sent as Referral" }),
      // All "Visit" touchpoints — needed to count distinct companies visited.
      Touchpoint.find({ ...live, type: "Visit" }).lean(),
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
    // Distinct companies visited: a visit counts by its companyId when it
    // has one, otherwise by the company of its linked requisition / person.
    const visited = new Set<string>();
    const reqIds = [...new Set(visits.map((v) => String(v.requisitionId || "")).filter(Boolean))];
    const personIds = [...new Set(visits.map((v) => String(v.personId || "")).filter(Boolean))];
    const [visitReqs, visitPeople] = await Promise.all([
      reqIds.length ? Requisition.find({ _id: { $in: reqIds } }).lean() : [],
      personIds.length ? Person.find({ _id: { $in: personIds } }).lean() : [],
    ]);
    const reqCompany = new Map(visitReqs.map((r) => [String(r._id), (r.company || "").trim().toLowerCase()]));
    const personCompany = new Map(visitPeople.map((p) => [String(p._id), (p.company || "").trim().toLowerCase()]));
    for (const v of visits) {
      const direct = v.companyId ? `id:${String(v.companyId)}` : "";
      const viaReq = v.requisitionId ? reqCompany.get(String(v.requisitionId)) || "" : "";
      const viaPerson = v.personId ? personCompany.get(String(v.personId)) || "" : "";
      const key = direct || (viaReq ? `name:${viaReq}` : "") || (viaPerson ? `name:${viaPerson}` : "");
      if (key) visited.add(key);
    }
    // Hired / placed: Candidate status "Placed" plus distinct candidates
    // with a CandidateSubmission status "Hired" who are not already
    // Placed, so nobody is counted twice.
    const hiredSubs = await CandidateSubmission.find({ ...live, status: "Hired" }).lean();
    const placedIds = new Set(
      (await Candidate.find({ ...live, status: "Placed" }).select("_id").lean()).map((c) => String(c._id)),
    );
    const extraHired = new Set(hiredSubs.map((s) => String(s.candidateId)).filter((id) => !placedIds.has(id)));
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
        companyVisits: visits.length,
        companiesVisited: visited.size,
        shortlistingCandidates,
        referredCandidates,
        hiredCount: placed + extraHired.size,
      },
    });
  } catch (e) {
    return mongooseError(e, "GET /api/stats");
  }
}
