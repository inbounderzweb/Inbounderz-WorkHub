import { z } from "zod";

const moment = z.iso.datetime({ offset: true, message: "Enter a date and time" });

/** Adding a session to a work timer's log by hand (no `entryId`), or correcting a finished one. */
export const editTimeEntrySchema = z.object({
  entryId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid entry").optional(),
  startedAt: moment,
  endedAt: moment,
  reason: z.string().trim().max(500).optional().default(""),
});
export type EditTimeEntryInput = z.output<typeof editTimeEntrySchema>;
