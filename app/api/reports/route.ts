import { NextRequest, NextResponse } from "next/server";
import { connectDB, dbNotConfiguredResponse, isDbConfigured } from "@/lib/mongodb";
import { Requisition, logActivity } from "@/lib/models";
import { getAuth } from "@/lib/auth";
import {
  badRequest,
  csvEscape,
  forbidden,
  mongooseError,
  ok,
  unauthorized,
} from "@/lib/http";
import { applyFilters, parseReportParams, ReportParamError } from "@/lib/reports/filters";
import { buildTrend, computeCohortConversion, computeKpis } from "@/lib/reports/metrics";
import { getDrilldown, getPeriodTouchpoints } from "@/lib/reports/drilldown";
import { collectExportData } from "@/lib/reports/exportData";
import { buildReportWorkbook } from "@/lib/export/excel";

export const dynamic = "force-dynamic";

// Reports — period-based (Asia/Dhaka), filterable, with drill-down.
// GET /api/reports                         → JSON report (any signed-in user)
// GET /api/reports?format=csv             → CSV download (Admin only; logged)
// GET /api/reports?format=xlsx            → .xlsx download (Admin only; logged)
// GET /api/reports?drilldown=<key>        → JSON report with drill-down records
// Query params: template (daily|weekly|monthly|company|followup|custom),
// period (today|yesterday|this-week|last-week|this-month|last-month|custom),
// from/to (YYYY-MM-DD, custom only), company, person, source, channel,
// stage, outcome, replyStatus, priority, submissionStatus, page, limit.
// JSON, CSV and XLSX all run the SAME period+filters query (applyFilters).
export async function GET(req: NextRequest) {
  if (!isDbConfigured()) return NextResponse.json(dbNotConfiguredResponse(), { status: 503 });
  try {
    await connectDB();
    const user = await getAuth(req);
    if (!user) return unauthorized();
    const { searchParams } = new URL(req.url);

    let parsed;
    try {
      parsed = parseReportParams(searchParams);
    } catch (e) {
      if (e instanceof ReportParamError) return badRequest(e.message);
      throw e;
    }
    let matches;
    try {
      matches = await applyFilters(parsed);
    } catch (e) {
      if (e instanceof ReportParamError) return badRequest(e.message);
      throw e;
    }

    const { period, template, filterEcho } = parsed;
    const periodDto = {
      key: period.key,
      label: period.label,
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      timezone: period.timezone,
    };

    // --- CSV export (Admin only) -------------------------------------------
    if (parsed.format === "csv") {
      if (user.role !== "Admin") return forbidden("Only an Admin can export reports.");
      const reqs = await Requisition.find(matches.requisition).sort({ collectedAt: -1, createdAt: -1 }).lean();
      const header = ["Company", "Role", "Source", "Stage", "Priority", "Headcount", "Skills", "Location", "Budget", "Received", "Assigned To", "Deadline"].join(",");
      const rows = reqs.map((r) =>
        [r.company, r.role, r.source, r.status, r.priority, r.headcount, (r.skills || []).join("; "), r.location || "", r.budget || "", r.receivedDate ? new Date(r.receivedDate).toISOString().slice(0, 10) : "", (r as Record<string, unknown>).assignedTo || "", (r as Record<string, unknown>).deadline ? new Date(String((r as Record<string, unknown>).deadline)).toISOString().slice(0, 10) : ""]
          .map(csvEscape)
          .join(","),
      );
      await logActivity({
        action: `Exported requisitions report as CSV (${reqs.length} rows)`,
        eventType: "export.generated",
        entityType: "report",
        entityLabel: "requisitions CSV",
        actorId: user.id,
        actorName: user.name,
        metadata: { format: "csv", template, period: period.key, filters: filterEcho, rows: reqs.length },
      });
      return new NextResponse([header, ...rows].join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="pr-partner-report.csv"',
        },
      });
    }

    // --- Shared report computation (JSON + XLSX) ---------------------------
    const [kpis, cohortConversion, trend] = await Promise.all([
      computeKpis(period, matches),
      computeCohortConversion(period, matches),
      buildTrend(period, matches),
    ]);

    // --- XLSX export (Admin only) ------------------------------------------
    if (parsed.format === "xlsx") {
      if (user.role !== "Admin") return forbidden("Only an Admin can export reports.");
      const exportData = await collectExportData(
        period,
        matches,
        kpis,
        cohortConversion,
        trend,
        template,
        filterEcho,
      );
      const buffer = await buildReportWorkbook(exportData);
      const rowCount =
        exportData.activities.length +
        exportData.requisitions.length +
        exportData.referrals.length +
        exportData.tasks.length;
      await logActivity({
        action: `Exported report as Excel (${rowCount} rows)`,
        eventType: "export.generated",
        entityType: "report",
        entityLabel: "report XLSX",
        actorId: user.id,
        actorName: user.name,
        metadata: { format: "xlsx", template, period: period.key, filters: filterEcho, rows: rowCount },
      });
      const dhaka = (d: { year: number; month: number; day: number }) =>
        `${d.year}-${String(d.month + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
      const filename =
        period.key === "custom"
          ? `pr-partner-report-${dhaka(period.start)}-to-${dhaka(period.end)}.xlsx`
          : `pr-partner-report-${period.key}.xlsx`;
      return new NextResponse(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Content-Length": String(buffer.length),
        },
      });
    }

    // --- JSON report ---------------------------------------------------------
    let records: Record<string, unknown>[];
    let totalRecords: number;
    try {
      if (parsed.drilldown) {
        const d = await getDrilldown(parsed.drilldown, period, matches, parsed.page, parsed.limit);
        records = d.records;
        totalRecords = d.total;
      } else {
        const d = await getPeriodTouchpoints(period, matches, parsed.page, parsed.limit);
        records = d.records;
        totalRecords = d.total;
      }
    } catch (e) {
      if (e instanceof ReportParamError) return badRequest(e.message);
      throw e;
    }

    return ok({
      report: {
        template,
        period: periodDto,
        filters: filterEcho,
        generatedAt: new Date().toISOString(),
        kpis,
        cohortConversion,
        trend,
        records,
        totalRecords,
        page: parsed.page,
        limit: parsed.limit,
      },
    });
  } catch (e) {
    return mongooseError(e, "GET /api/reports");
  }
}
