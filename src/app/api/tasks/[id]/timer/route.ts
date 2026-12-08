import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { taskTimerSchema } from "@/lib/validations/task";
import { editTimeEntrySchema } from "@/lib/validations/time-entry";
import { editTaskTime, setTimer } from "@/services/task.service";

/** Start / pause the work timer. Only the task owner may call it. */
export const POST = withAuth<RouteContext<"/api/tasks/[id]/timer">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  const body = await parseBody(req, taskTimerSchema);
  await setTimer(user, id, body.action, body.reason);
  return { ok: true };
}, { permission: "task:update-status" });

/** Correct a finished time entry. The service decides who may. */
export const PATCH = withAuth<RouteContext<"/api/tasks/[id]/timer">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  await editTaskTime(user, id, await parseBody(req, editTimeEntrySchema));
  return { ok: true };
}, { permission: "task:read" });
