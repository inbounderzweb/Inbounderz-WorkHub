import { assertObjectId, badRequest, withAuth } from "@/lib/api";
import { pychardScope } from "@/services/pychard/scope";
import { pychardStageTasks } from "@/services/pychard/workspace.service";

/** Tasks in one stage. `__unstaged` lists tasks without an active stage. */
export const GET = withAuth<RouteContext<"/api/pychard/projects/[id]/stages/[stage]">>(async (_req, ctx, user) => {
  const { id, stage } = await ctx.params;
  assertObjectId(id);
  if (!/^[A-Za-z0-9_]{1,40}$/.test(stage)) throw badRequest("Invalid stage");
  return pychardStageTasks(await pychardScope(user), id, stage);
}, { permission: "pychard:view", module: "pychard" });
