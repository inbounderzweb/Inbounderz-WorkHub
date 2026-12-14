import { assertObjectId, withAuth } from "@/lib/api";
import { pychardScope } from "@/services/pychard/scope";
import { pychardWorkspace } from "@/services/pychard/workspace.service";

/** One project's Pychard workspace: stages with live progress, milestones, health. */
export const GET = withAuth<RouteContext<"/api/pychard/projects/[id]">>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return pychardWorkspace(await pychardScope(user), id);
}, { permission: "pychard:view", module: "pychard" });
