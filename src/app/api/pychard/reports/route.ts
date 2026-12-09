import { parseQuery, withAuth } from "@/lib/api";
import { pychardReportSchema } from "@/lib/validations/pychard";
import { pychardReport } from "@/services/pychard/reports.service";
import { pychardScope } from "@/services/pychard/scope";

/** CSV export. Each report type has the same scope as the screen it comes from. */
export const GET = withAuth(async (req, _ctx, user) => {
  const { filename, body } = await pychardReport(await pychardScope(user), parseQuery(req, pychardReportSchema));
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}, { permission: "pychard:view", module: "pychard" });
