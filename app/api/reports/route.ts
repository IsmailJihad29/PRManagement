import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, Person, Touchpoint, Candidate, REQUISITION_STAGES, SOURCES } from "@/lib/models";

export const dynamic = "force-dynamic";

function pct(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

// Reports — weekly/monthly aggregates straight from MongoDB.
// GET /api/reports            → JSON aggregates
// GET /api/reports?format=csv → CSV download (one row per requisition)
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format");

    const [reqs, people, candidates, touchpoints] = await Promise.all([
      Requisition.find({}).lean(),
      Person.find({}).lean(),
      Candidate.find({}).lean(),
      Touchpoint.find({}).lean(),
    ]);

    if (format === "csv") {
      const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const header = ["Company", "Role", "Source", "Stage", "Priority", "Headcount", "Skills", "Location", "Budget", "Received", "Assigned To", "Deadline"].join(",");
      const rows = reqs.map((r) =>
        [r.company, r.role, r.source, r.status, r.priority, r.headcount, (r.skills || []).join("; "), r.location || "", r.budget || "", r.receivedDate ? new Date(r.receivedDate).toISOString().slice(0, 10) : "", (r as Record<string, unknown>).assignedTo || "", (r as Record<string, unknown>).deadline ? new Date(String((r as Record<string, unknown>).deadline)).toISOString().slice(0, 10) : ""]
          .map(esc)
          .join(",")
      );
      return new NextResponse([header, ...rows].join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="pr-partner-report.csv"',
        },
      });
    }

    const bySource: Record<string, number> = Object.fromEntries(SOURCES.map((s) => [s, 0]));
    const byStage: Record<string, number> = Object.fromEntries(REQUISITION_STAGES.map((s) => [s, 0]));
    const byPriority: Record<string, number> = { Low: 0, Medium: 0, High: 0 };
    for (const r of reqs) {
      if (r.source in bySource) bySource[r.source] += 1;
      if (r.status in byStage) byStage[r.status] += 1;
      if (r.priority in byPriority) byPriority[r.priority] += 1;
    }
    const placed = candidates.filter((c) => c.status === "Placed").length;
    const referred = candidates.filter((c) => c.status === "Sent as Referral").length;
    const conversion = {
      newCount: reqs.length,
      booked: byStage.Booked || 0,
      referred: byStage.Referred || 0,
      placed,
      newToBookedPct: pct(byStage.Booked || 0, reqs.length),
      bookedToReferredPct: pct(byStage.Referred || 0, byStage.Booked || 0),
      referredToPlacedPct: pct(placed, referred),
    };

    const byCompany = new Map<string, { company: string; placed: number; referred: number; requisitions: number }>();
    for (const r of reqs) {
      const row = byCompany.get(r.company) || { company: r.company, placed: 0, referred: 0, requisitions: 0 };
      row.requisitions += 1;
      byCompany.set(r.company, row);
    }
    for (const c of candidates) {
      if (!c.requisitionId) continue;
      const r = reqs.find((x) => String(x._id) === String(c.requisitionId));
      if (!r) continue;
      const row = byCompany.get(r.company);
      if (!row) continue;
      if (c.status === "Placed") row.placed += 1;
      if (c.status === "Sent as Referral") row.referred += 1;
    }
    const placementsByCompany = [...byCompany.values()].sort((a, b) => b.placed - a.placed || b.requisitions - a.requisitions);

    const monthlyMap = new Map<string, { month: string; requisitions: number; placed: number }>();
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      monthlyMap.set(key, { month: key, requisitions: 0, placed: 0 });
    }
    for (const r of reqs) {
      const d = new Date(r.createdAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const row = monthlyMap.get(key);
      if (row) row.requisitions += 1;
    }
    for (const c of candidates) {
      if (c.status !== "Placed") continue;
      const d = new Date(c.updatedAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const row = monthlyMap.get(key);
      if (row) row.placed += 1;
    }

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const followUpsDue = touchpoints.filter(
      (t) => t.nextFollowUpDate && new Date(t.nextFollowUpDate) >= startOfToday && new Date(t.nextFollowUpDate) < new Date(now.getTime() + 24 * 60 * 60 * 1000)
    ).length;
    const followUpsOverdue = touchpoints.filter(
      (t) => t.nextFollowUpDate && new Date(t.nextFollowUpDate) < startOfToday
    ).length;
    const waitingForReply = touchpoints.filter((t) => t.replyStatus === "Waiting for reply").length;
    const activePartners = people.filter((p) => ["Connected", "Active Partner"].includes(p.connectionStatus)).length;

    return NextResponse.json({
      configured: true,
      report: {
        totalRequisitions: reqs.length,
        totalPeople: people.length,
        totalCandidates: candidates.length,
        placed,
        bySource,
        byStage,
        byPriority,
        conversion,
        placementsByCompany,
        monthly: [...monthlyMap.values()],
        followUpsDue,
        followUpsOverdue,
        waitingForReply,
        activePartners,
      },
    });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
