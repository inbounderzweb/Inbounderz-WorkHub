import { z } from "zod";
import { TASK_PRIORITIES } from "@/lib/constants";
import { objectId } from "./common";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

/** One department's share of a service requirement. */
export const dispatchItemSchema = z.object({
  department: objectId,
  /** Employees of that department who do the work. Empty means the Department Head receives it. */
  assignees: z.array(objectId).max(10).optional().default([]),
  work: z.string().trim().min(3, "Say what this department must deliver").max(2000),
  checklist: z.array(z.string().trim().min(1).max(300)).min(1, "Add at least one checklist item").max(30),
  startDate: day,
  deadline: day,
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
  instructions: z.string().trim().max(5000).optional().default(""),
}).refine((v) => v.deadline >= v.startDate, { path: ["deadline"], message: "The deadline can't be before the start date" });

/** The Project Manager sends one service requirement to one or more departments, each as its own task. */
export const dispatchRequirementSchema = z.object({
  items: z.array(dispatchItemSchema).min(1, "Add at least one department").max(10),
}).superRefine((v, ctx) => {
  const seen = new Set<string>();
  v.items.forEach((i, n) => { if (seen.has(i.department)) ctx.addIssue({ code: "custom", path: ["items", n, "department"], message: "This department is already listed" }); seen.add(i.department); });
});
export type DispatchRequirementInput = z.output<typeof dispatchRequirementSchema>;
