import { parseBody, withAuth } from "@/lib/api";
import { holidayCommandSchema } from "@/lib/validations/holiday";
import { applyHolidayCommand } from "@/services/holiday.service";

/** Applies a typed holiday command after its preview was confirmed (see lib/holiday-command.ts). */
export const POST = withAuth(async (req, _ctx, user) => applyHolidayCommand(user, await parseBody(req, holidayCommandSchema)), { permission: "settings:manage" });
