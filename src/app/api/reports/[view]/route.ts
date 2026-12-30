import { parseQuery, unprocessable, withAuth } from "@/lib/api";
import { REPORT_VIEWS, reportFilterSchema } from "@/lib/validations/report";
import {
  reportCsv, reportDelays, reportFile, reportDepartments, reportEstimates, reportPeople, reportProject, reportProjects, reportScope, reportSummary, reportTimesheet,
} from "@/services/report.service";

/**
 * One report as JSON, or with `format=csv|xlsx|pdf` as a file download. Every report is limited by reportScope
 * (company / managed projects / headed departments) and shows money only with `report:financials`.
 */
export const GET = withAuth<RouteContext<"/api/reports/[view]">>(async (req, ctx, user) => {
  const { view } = await ctx.params;
  if (!(REPORT_VIEWS as readonly string[]).includes(view)) throw unprocessable("Unknown report");
  const scope = await reportScope(user);
  const f = parseQuery(req, reportFilterSchema);
  if (f.format === "csv") {
    const { filename, body } = await reportCsv(scope, view, f);
    return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" } });
  }
  if (f.format === "xlsx" || f.format === "pdf") {
    const { filename, body, type } = await reportFile(scope, view, f, f.format);
    return new Response(body as BodyInit, { headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" } });
  }
  switch (view) {
    case "summary": return reportSummary(scope, f);
    case "timesheet": return reportTimesheet(scope, f);
    case "projects": return reportProjects(scope, f);
    case "project": return reportProject(scope, f.id, f);
    case "departments": return reportDepartments(scope, f);
    case "people": return reportPeople(scope, f);
    case "estimates": return reportEstimates(scope, f);
    default: return reportDelays(scope, f);
  }
}, { module: "reports" });
