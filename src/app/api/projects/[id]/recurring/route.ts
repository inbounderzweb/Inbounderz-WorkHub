import { assertObjectId, parseBody, parseQuery, withAuth } from "@/lib/api";
import { createRecurringServiceSchema, recurringListQuerySchema } from "@/lib/validations/recurring";
import { createRecurringService, listRecurringServices } from "@/services/recurring-service.service";

type Ctx = RouteContext<"/api/projects/[id]/recurring">;

/** The project's monthly recurring services with their progress. */
export const GET = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  const { status } = parseQuery(req, recurringListQuerySchema);
  return listRecurringServices(user, id, status);
}, { permission: "project:read" });

/** Adds a monthly deliverable and generates its months (all of them, or the next ones when unlimited). */
export const POST = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return Response.json(await createRecurringService(user, id, await parseBody(req, createRecurringServiceSchema)), { status: 201 });
}, { permission: "project:manage" });
