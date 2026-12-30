import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optionalId = z.union([z.literal(""), z.string().regex(/^[a-f\d]{24}$/i, "Invalid id")]).optional().default("");

export const REPORT_VIEWS = ["summary", "timesheet", "projects", "project", "departments", "people", "estimates", "delays"] as const;

/** Filters shared by every report. Dates are whole days, both ends included; the default is this month so far. */
export const reportFilterSchema = z
  .object({
    from: day.optional(),
    to: day.optional(),
    project: optionalId,
    department: optionalId,
    employee: optionalId,
    client: optionalId,
    /** Projects report: OPEN (planning / active / on hold), CLOSED (completed), or every status. */
    status: z.enum(["", "OPEN", "CLOSED", "CANCELLED"]).optional().default(""),
    /** Timesheet only: which entries. */
    kind: z.enum(["", "TIMER", "MANUAL", "RUNNING", "EDITED"]).optional().default(""),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    pageSize: z.coerce.number().int().min(10).max(200).default(50),
    /** `csv`, `xlsx` or `pdf` downloads the same report as a file. */
    format: z.enum(["", "json", "csv", "xlsx", "pdf"]).optional().default(""),
    /** Project report: which project. */
    id: optionalId,
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ["to"], message: "The end date must be on or after the start date" });
export type ReportFilterInput = z.output<typeof reportFilterSchema>;

export const costRateSchema = z.object({
  user: z.string().regex(/^[a-f\d]{24}$/i, "Choose a person"),
  hourlyCost: z.coerce.number().min(0, "Can't be negative").max(1_000_000, "That's too high"),
  effectiveFrom: day,
  note: z.string().trim().max(300).optional().default(""),
});
export type CostRateInput = z.output<typeof costRateSchema>;
