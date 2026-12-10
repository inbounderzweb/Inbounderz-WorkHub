import { forbidden, parseQuery, withAuth } from "@/lib/api";
import { workloadEmployeesQuerySchema } from "@/lib/validations/workload";
import { pychardScope, requireCan } from "@/services/pychard/scope";
import { canViewWorkload, workloadEmployees, workloadOverview } from "@/services/workload.service";

/**
 * Workload inside Pychard. The numbers come from the Workload module's own service, with its own limits:
 * this needs both the Pychard workload permission and access to team workload.
 */
export const GET = withAuth(async (req, _ctx, user) => {
  requireCan(await pychardScope(user), "workload");
  if (!canViewWorkload(user)) throw forbidden("You don't have access to team workload");
  const q = parseQuery(req, workloadEmployeesQuerySchema);
  const [overview, employees] = await Promise.all([workloadOverview(user, q), workloadEmployees(user, q)]);
  return { overview, employees };
}, { permission: "pychard:view", module: "pychard" });
