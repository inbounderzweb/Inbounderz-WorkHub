import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { recurringActionSchema } from "@/lib/validations/recurring";
import { recurringServiceAction } from "@/services/recurring-service.service";

/** Pause, resume or cancel one recurring service. Other services and one-time tasks are untouched. */
export const POST = withAuth<RouteContext<"/api/recurring/[id]/actions">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return recurringServiceAction(user, id, await parseBody(req, recurringActionSchema));
}, { permission: "project:manage" });
