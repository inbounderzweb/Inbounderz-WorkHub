import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { editTimeEntrySchema } from "@/lib/validations/time-entry";
import { editTicketTime } from "@/services/ticket.service";

/** Correct a finished time entry. The service decides who may. */
export const PATCH = withAuth<RouteContext<"/api/tickets/[id]/timer">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  await editTicketTime(user, id, await parseBody(req, editTimeEntrySchema));
  return { ok: true };
}, { permission: "ticket:create" });
