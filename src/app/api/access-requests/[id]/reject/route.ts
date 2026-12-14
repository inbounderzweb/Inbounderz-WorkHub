import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { rejectAccessSchema } from "@/lib/validations/access-request";
import { rejectAccess } from "@/services/access-request.service";

export const POST = withAuth<RouteContext<"/api/access-requests/[id]/reject">>(
  async (req, ctx, user) => {
    const { id } = await ctx.params;
    assertObjectId(id);
    const { reason } = await parseBody(req, rejectAccessSchema);
    return rejectAccess(user, id, reason);
  },
  { permission: "access:approve" }
);
