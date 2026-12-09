import { assertObjectId, withAuth } from "@/lib/api";
import { dependencyImpact } from "@/services/pychard/impact.service";
import { pychardScope } from "@/services/pychard/scope";

/** Delayed or blocked tasks and everything downstream of them. */
export const GET = withAuth<RouteContext<"/api/pychard/projects/[id]/impact">>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return dependencyImpact(await pychardScope(user), id);
}, { permission: "pychard:view", module: "pychard" });
