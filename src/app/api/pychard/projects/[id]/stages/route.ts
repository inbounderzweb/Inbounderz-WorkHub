import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { updateStagesSchema } from "@/lib/validations/pychard";
import { pychardScope } from "@/services/pychard/scope";
import { updateProjectStages } from "@/services/pychard/workspace.service";

/** Replace the project's stage list (add, rename, reorder, disable). Project managers with the permission only. */
export const PUT = withAuth<RouteContext<"/api/pychard/projects/[id]/stages">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return { stages: await updateProjectStages(await pychardScope(user), id, await parseBody(req, updateStagesSchema)) };
}, { permission: "pychard:view", module: "pychard" });
