import { assertObjectId, withAuth } from "@/lib/api";
import { reopenAccess } from "@/services/access-request.service";

export const POST = withAuth<RouteContext<"/api/access-requests/[id]/reopen">>(
  async (_req, ctx, user) => {
    const { id } = await ctx.params;
    assertObjectId(id);
    return reopenAccess(user, id);
  },
  { permission: "access:approve" }
);
