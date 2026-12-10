import { parseBody, withAuth } from "@/lib/api";
import { costRateSchema } from "@/lib/validations/report";
import { listCostRates, reportScope, setCostRate } from "@/services/report.service";

/** Hourly cost rates: visible with `report:financials`, changed only by a Super Admin. */
export const GET = withAuth(async (_req, _ctx, user) => listCostRates(await reportScope(user)), { permission: "report:financials", module: "reports" });

export const POST = withAuth(async (req, _ctx, user) => {
  await setCostRate(await reportScope(user), await parseBody(req, costRateSchema));
  return { ok: true };
}, { permission: "report:financials", module: "reports" });
