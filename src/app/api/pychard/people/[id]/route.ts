import { assertObjectId, parseQuery, withAuth } from "@/lib/api";
import { pychardFilterSchema } from "@/lib/validations/pychard";
import { pychardContribution } from "@/services/pychard/analytics.service";
import { pychardScope } from "@/services/pychard/scope";

/** One person's contribution. Your own always; others need the contributions permission and must be in scope. */
export const GET = withAuth<RouteContext<"/api/pychard/people/[id]">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return pychardContribution(await pychardScope(user), id, parseQuery(req, pychardFilterSchema));
}, { permission: "pychard:view", module: "pychard" });
