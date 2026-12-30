import { parseBody, withAuth } from "@/lib/api";
import { holidayImportSchema } from "@/lib/validations/holiday";
import { importHolidays } from "@/services/holiday.service";

/** Rows read from an uploaded sheet (read and previewed in the browser). Merges by date + name. */
export const POST = withAuth(async (req, _ctx, user) => importHolidays(user, await parseBody(req, holidayImportSchema)), { permission: "settings:manage" });
