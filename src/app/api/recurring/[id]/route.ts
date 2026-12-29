import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { updateRecurringServiceSchema } from "@/lib/validations/recurring";
import { getRecurringService, updateRecurringService } from "@/services/recurring-service.service";

type Ctx = RouteContext<"/api/recurring/[id]">;

/** One recurring service with every month in order. */
export const GET = withAuth<Ctx>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return getRecurringService(user, id);
}, { permission: "project:read" });

export const PATCH = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return updateRecurringService(user, id, await parseBody(req, updateRecurringServiceSchema));
}, { permission: "project:manage" });
