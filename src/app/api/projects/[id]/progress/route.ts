import { assertObjectId, withAuth } from "@/lib/api";
import { departmentProgress } from "@/services/department-progress.service";

/** Each department's progress on the project, limited to what the viewer may see. */
export const GET = withAuth<RouteContext<"/api/projects/[id]/progress">>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return departmentProgress(user, id);
}, { permission: "project:read" });
