import { assertObjectId, withAuth } from "@/lib/api";
import { deleteServiceType } from "@/services/service-type.service";

export const DELETE = withAuth<RouteContext<"/api/service-types/[id]">>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  await deleteServiceType(user, id);
  return { ok: true };
});
