import { z } from "zod";
import { TASK_PRIORITIES } from "@/lib/constants";
import { MAX_RECURRING_MONTHS, RECURRING_STATUSES } from "@/lib/recurring";
import { objectId, optionalDateString, optionalObjectId } from "./common";

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month");

/**
 * Duration: a number of months, or "" / null / undefined for "Unlimited until project closure".
 * An empty duration is never read as zero months.
 */
const durationMonths = z
  .union([z.literal(""), z.null(), z.coerce.number().int("Whole months only").min(1, "At least 1 month").max(MAX_RECURRING_MONTHS, `At most ${MAX_RECURRING_MONTHS} months`)])
  .optional()
  .transform((v) => (typeof v === "number" ? v : null));

export const createRecurringServiceSchema = z
  .object({
    title: z.string().trim().min(2, "Name the deliverable").max(150),
    department: objectId,
    projectService: optionalObjectId,
    instructions: z.string().trim().max(5000).optional().default(""),
    checklist: z.array(z.string().trim().min(1).max(300)).max(50).optional().default([]),
    durationMonths,
    startPeriod: period,
    firstStartDate: optionalDateString,
    firstDueDate: optionalDateString,
    deliveryDay: z.coerce.number().int().min(1, "Day 1–31").max(31, "Day 1–31"),
    priority: z.enum(TASK_PRIORITIES).optional().default("MEDIUM"),
    owner: optionalObjectId,
    backupOwner: optionalObjectId,
  })
  .superRefine((v, ctx) => {
    if (v.firstDueDate && !v.firstDueDate.startsWith(v.startPeriod)) {
      ctx.addIssue({ code: "custom", path: ["firstDueDate"], message: "The first due date must fall in the start month" });
    }
    if (v.firstStartDate && v.firstDueDate && v.firstStartDate > v.firstDueDate) {
      ctx.addIssue({ code: "custom", path: ["firstStartDate"], message: "Start can't be after the first due date" });
    }
    if (v.owner && v.backupOwner && v.owner === v.backupOwner) {
      ctx.addIssue({ code: "custom", path: ["backupOwner"], message: "Pick someone other than the owner" });
    }
  });
export type CreateRecurringServiceInput = z.input<typeof createRecurringServiceSchema>;

/** Changes apply to months not yet started; months already in progress or finished keep their history. */
export const updateRecurringServiceSchema = z.object({
  title: z.string().trim().min(2).max(150).optional(),
  instructions: z.string().trim().max(5000).optional(),
  deliveryDay: z.coerce.number().int().min(1).max(31).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  owner: optionalObjectId,
  backupOwner: optionalObjectId,
});

export const recurringActionSchema = z.object({
  action: z.enum(["pause", "resume", "cancel"]),
  reason: z.string().trim().max(1000).optional().default(""),
});

export const recurringListQuerySchema = z.object({
  status: z.union([z.literal(""), z.enum(RECURRING_STATUSES)]).optional().default(""),
});

/**
 * One monthly deliverable chosen while creating a project (e.g. "Poster design", 6 months). The project
 * supplies the start month; the department must be one of the project's departments.
 */
export const monthlyDeliverableSchema = z.object({
  title: z.string().trim().min(2, "Name the deliverable").max(150),
  department: objectId,
  durationMonths,
  deliveryDay: z.coerce.number().int().min(1, "Day 1–31").max(31, "Day 1–31").optional().default(25),
  owner: optionalObjectId,
  instructions: z.string().trim().max(5000).optional().default(""),
});
export type MonthlyDeliverableInput = z.input<typeof monthlyDeliverableSchema>;
