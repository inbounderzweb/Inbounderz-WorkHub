import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { departmentActionSchema } from "@/lib/validations/handover";
import { performDepartmentAction } from "@/services/project-department.service";

type Ctx = RouteContext<"/api/projects/[id]/departments/[deptId]">;

/** approve | reject | assign one requested department. Only the project's Project Manager (or a Super Admin); the service re-checks. */
export const POST = withAuth<Ctx>(async (req, ctx, user) => {
  const { id, deptId } = await ctx.params;
  assertObjectId(id);
  assertObjectId(deptId);
  return performDepartmentAction(user, id, deptId, await parseBody(req, departmentActionSchema));
}, { permission: "project:read" });
