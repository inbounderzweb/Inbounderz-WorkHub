import { assertObjectId, parseBody, parseQuery, withAuth } from "@/lib/api";
import { calendarQuerySchema, createContentSchema } from "@/lib/validations/content-calendar";
import { createContent, projectCalendar } from "@/services/content-calendar.service";

type Ctx = RouteContext<"/api/projects/[id]/calendar">;

export const GET = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  const { month, today } = parseQuery(req, calendarQuerySchema);
  return projectCalendar(user, id, month, today);
}, { permission: "project:read", module: "projects" });

// Who may add a post is decided per project in the service.
export const POST = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return Response.json(await createContent(user, id, await parseBody(req, createContentSchema)), { status: 201 });
}, { permission: "project:read", module: "projects" });
