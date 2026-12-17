import { z } from "zod";
import { parseQuery, withAuth } from "@/lib/api";
import { isCalendarDay } from "@/lib/content-calendar";
import { myWork } from "@/services/agenda.service";

const querySchema = z.object({ today: z.string().refine(isCalendarDay, "Pick a valid date") });

/** The signed-in person's tasks and tickets, pending and done (their profile's "My work"). */
export const GET = withAuth(async (req, _ctx, user) => myWork(user, parseQuery(req, querySchema).today));
