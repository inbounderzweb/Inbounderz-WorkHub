import { assertObjectId, withAuth } from "@/lib/api";
import { getUserAccess } from "@/services/user-access.service";

type Ctx = RouteContext<"/api/access/users/[id]">;

export const GET = withAuth<Ctx>(
  async (_req, ctx, user) => {
    const { id } = await ctx.params;
    assertObjectId(id);
    return getUserAccess(user, id);
  },
  { permission: "settings:manage" }
);
