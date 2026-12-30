import { z } from "zod";
import { HOLIDAY_TYPES, MAX_HOLIDAY_IMPORT_ROWS } from "@/lib/holidays";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-10-02").refine((d) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}, "Not a real date");

export const holidaySchema = z.object({
  date: day,
  name: z.string().trim().min(2, "Name the holiday").max(120),
  type: z.enum(HOLIDAY_TYPES).default("OTHER"),
  officeClosed: z.boolean().default(false),
  note: z.string().trim().max(300).optional().default(""),
});
export type HolidayInput = z.input<typeof holidaySchema>;

export const updateHolidaySchema = holidaySchema.partial();

export const holidayImportSchema = z.object({
  rows: z.array(holidaySchema).min(1, "Nothing to import").max(MAX_HOLIDAY_IMPORT_ROWS),
});

export const holidayListQuerySchema = z
  .object({
    year: z.coerce.number().int().min(2000).max(2200).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ["to"], message: "The end date must be after the start" });

const objectIdList = z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(MAX_HOLIDAY_IMPORT_ROWS).optional().default([]);

/** A confirmed command: the exact changes its preview showed. */
export const holidayCommandSchema = z
  .object({
    command: z.string().trim().min(1).max(300),
    add: z.array(holidaySchema).max(MAX_HOLIDAY_IMPORT_ROWS).optional().default([]),
    removeIds: objectIdList,
    openIds: objectIdList,
  })
  .refine((v) => v.add.length + v.removeIds.length + v.openIds.length > 0, { message: "Nothing to change" });
