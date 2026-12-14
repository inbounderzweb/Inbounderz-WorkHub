import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { syncClientDepartmentsSchema } from "@/lib/validations/client-department";
import { listClientDepartments, syncClientDepartments } from "@/services/client-department.service";

type Ctx = RouteContext<"/api/clients/[id]/departments">;

export const GET = withAuth<Ctx>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return listClientDepartments(user, id);
}, { permission: "client:read" });

/** Replaces the client's department list. Heads are honoured only for a Project Manager or Admin; the service re-checks. */
export const PUT = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return syncClientDepartments(user, id, await parseBody(req, syncClientDepartmentsSchema));
}, { permission: "client:update" });
