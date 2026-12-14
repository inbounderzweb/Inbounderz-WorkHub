import { parseQuery, withAuth } from "@/lib/api";
import { remindersQuerySchema } from "@/lib/validations/content-calendar";
import { myReminders } from "@/services/content-calendar.service";

/** The signed-in person's post reminders for their current date. */
export const GET = withAuth(async (req, _ctx, user) => myReminders(user, parseQuery(req, remindersQuerySchema).today));
