import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { updateHolidaySchema } from "@/lib/validations/holiday";
import { deleteHoliday, updateHoliday } from "@/services/holiday.service";

type Ctx = RouteContext<"/api/holidays/[id]">;

export const PATCH = withAuth<Ctx>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return updateHoliday(user, id, await parseBody(req, updateHolidaySchema));
}, { permission: "settings:manage" });

export const DELETE = withAuth<Ctx>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  await deleteHoliday(user, id);
  return { ok: true };
}, { permission: "settings:manage" });
