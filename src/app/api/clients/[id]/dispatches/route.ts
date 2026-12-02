import { assertObjectId, withAuth } from "@/lib/api";
import { listDispatches } from "@/services/requirement-dispatch.service";

type Ctx = RouteContext<"/api/clients/[id]/dispatches">;

export const GET = withAuth<Ctx>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return listDispatches(user, id);
}, { permission: "client:read" });
