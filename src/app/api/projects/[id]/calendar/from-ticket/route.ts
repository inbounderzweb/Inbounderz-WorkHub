import { z } from "zod";
import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { objectId } from "@/lib/validations/common";
import { addTicketToCalendar } from "@/services/content-calendar.service";

type Ctx = RouteContext<"/api/projects/[id]/calendar/from-ticket">;

/** Puts one of the caller's tickets on the project calendar, on its due date. */
export const POST = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  const { ticket } = await parseBody(req, z.object({ ticket: objectId }));
  return addTicketToCalendar(user, id, ticket);
}, { permission: "project:read", module: "projects" });
