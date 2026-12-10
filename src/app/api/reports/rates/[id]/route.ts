import { withAuth } from "@/lib/api";
import { deleteCostRate, reportScope } from "@/services/report.service";

export const DELETE = withAuth<RouteContext<"/api/reports/rates/[id]">>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  await deleteCostRate(await reportScope(user), id);
  return { ok: true };
}, { permission: "report:financials", module: "reports" });
