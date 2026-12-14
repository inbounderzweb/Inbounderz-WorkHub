import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { approveAccessSchema } from "@/lib/validations/access-request";
import { approveAccess } from "@/services/access-request.service";

export const POST = withAuth<RouteContext<"/api/access-requests/[id]/approve">>(
  async (req, ctx, user) => {
    const { id } = await ctx.params;
    assertObjectId(id);
    const input = await parseBody(req, approveAccessSchema);
    return approveAccess(user, id, input);
  },
  { permission: "access:approve" }
);
