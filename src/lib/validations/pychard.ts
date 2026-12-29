import { z } from "zod";
import { MAX_STAGE_NAME, MAX_STAGES } from "@/lib/stages";
import { PROJECT_STATUSES } from "@/lib/constants";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optionalId = z.union([z.literal(""), z.string().regex(/^[a-f\d]{24}$/i, "Invalid id")]).optional().default("");

/** Filters shared by the dashboard, drill-downs and reports. Dates are whole days, both ends included. */
export const pychardFilterSchema = z
  .object({
    from: day.optional(),
    to: day.optional(),
    project: optionalId,
    department: optionalId,
    employee: optionalId,
    /** "OPEN" = everything except closed and cancelled projects. */
    status: z.union([z.literal(""), z.literal("OPEN"), z.enum(PROJECT_STATUSES)]).optional().default(""),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ["to"], message: "The end date must be on or after the start date" });
export type PychardFilterInput = z.output<typeof pychardFilterSchema>;

export const ACTIVITY_KINDS = ["all", "created", "assigned", "status", "completed", "reopened", "review", "blocker", "comment", "project"] as const;

export const pychardActivitySchema = z.object({
  project: optionalId,
  department: optionalId,
  kind: z.enum(ACTIVITY_KINDS).optional().default("all"),
  from: day.optional(),
  to: day.optional(),
  page: z.coerce.number().int().min(1).max(50).default(1),
  pageSize: z.coerce.number().int().min(5).max(50).default(20),
});

/** Time spent: the dashboard filters, plus "range" (sessions started in the dates) or "all" (every session). */
export const pychardTimeSchema = z.object({ period: z.enum(["range", "all"]).optional().default("range") }).and(pychardFilterSchema);
export type PychardTimeInput = z.output<typeof pychardTimeSchema>;

export const REPORT_TYPES = ["projects", "departments", "contributions", "time", "delayed", "milestones", "activity"] as const;
export const pychardReportSchema = z.object({ type: z.enum(REPORT_TYPES) }).and(pychardFilterSchema);

/**
 * The whole stage list, in display order. Every existing stage must be sent (stages are disabled, never
 * deleted, so tasks keep a valid stage). A stage without `key` is new.
 */
export const updateStagesSchema = z.object({
  stages: z
    .array(
      z.object({
        key: z.string().trim().max(40).optional(),
        name: z.string().trim().min(2, "Name is too short").max(MAX_STAGE_NAME),
        enabled: z.boolean(),
        departments: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(50).default([]),
      })
    )
    .min(2)
    .max(MAX_STAGES, `At most ${MAX_STAGES} stages`),
});
export type UpdateStagesInput = z.output<typeof updateStagesSchema>;
