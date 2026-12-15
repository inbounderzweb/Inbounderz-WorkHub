import { z } from "zod";
import { CONTENT_PLATFORMS, CONTENT_STATUSES, isCalendarDay } from "@/lib/content-calendar";
import { objectId } from "./common";

const day = z.string().refine(isCalendarDay, "Pick a valid date");

/** Without defaults, so a PATCH never overwrites fields it didn't send. */
const fields = {
  title: z.string().trim().min(2, "Give the post a name").max(150),
  notes: z.string().trim().max(2000),
  platforms: z.array(z.enum(CONTENT_PLATFORMS)).max(CONTENT_PLATFORMS.length),
  date: day,
  time: z.union([z.literal(""), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Invalid time")]),
  people: z.array(objectId).min(1, "Mention at least one person").max(30),
  remindDaysBefore: z.number().int().min(0).max(30),
  status: z.enum(CONTENT_STATUSES),
  important: z.boolean(),
};

export const createContentSchema = z.object({
  ...fields,
  notes: fields.notes.default(""),
  platforms: fields.platforms.default([]),
  time: fields.time.default(""),
  remindDaysBefore: fields.remindDaysBefore.default(1),
  status: fields.status.default("PLANNED"),
  important: fields.important.default(false),
});

export const updateContentSchema = z.object({ ...fields, ticket: objectId }).partial();

export const calendarQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid month"),
  /** The viewer's own date, which decides what counts as missed. */
  today: day,
});

export const remindersQuerySchema = z.object({ today: day });
