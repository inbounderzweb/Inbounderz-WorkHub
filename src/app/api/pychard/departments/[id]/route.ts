import { assertObjectId, parseQuery, withAuth } from "@/lib/api";
import { pychardFilterSchema } from "@/lib/validations/pychard";
import { pychardDepartment } from "@/services/pychard/analytics.service";
import { pychardScope } from "@/services/pychard/scope";

/** Department drill-down. Departments outside the viewer's scope answer 404. */
export const GET = withAuth<RouteContext<"/api/pychard/departments/[id]">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return pychardDepartment(await pychardScope(user), id, parseQuery(req, pychardFilterSchema));
}, { permission: "pychard:view", module: "pychard" });
