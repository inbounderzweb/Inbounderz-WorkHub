import { z } from "zod";
import { parseQuery, withAuth } from "@/lib/api";
import { isCalendarDay } from "@/lib/content-calendar";
import { myAgenda } from "@/services/agenda.service";

const day = z.string().refine(isCalendarDay, "Pick a valid date");
const agendaQuerySchema = z.object({ from: day, to: day }).refine((q) => q.from <= q.to && Date.parse(q.to) - Date.parse(q.from) <= 62 * 86_400_000, { message: "Ask for at most two months at a time", path: ["to"] });

/** The signed-in person's own posts, tasks and tickets due between two days (the title-bar calendar). */
export const GET = withAuth(async (req, _ctx, user) => {
  const { from, to } = parseQuery(req, agendaQuerySchema);
  return myAgenda(user, from, to);
});
