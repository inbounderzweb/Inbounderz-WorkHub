import { parseBody, parseQuery, withAuth } from "@/lib/api";
import { holidayListQuerySchema, holidaySchema } from "@/lib/validations/holiday";
import { createHoliday, listHolidays } from "@/services/holiday.service";

/** The company holiday calendar: everyone signed in can read it; administrators add days. */
export const GET = withAuth(async (req) => listHolidays(parseQuery(req, holidayListQuerySchema)));

export const POST = withAuth(async (req, _ctx, user) => Response.json(await createHoliday(user, await parseBody(req, holidaySchema)), { status: 201 }), { permission: "settings:manage" });
