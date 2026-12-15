import { z } from "zod";
import { CURRENCIES, DEFAULT_CURRENCY, MIN_REJECTION_REASON, REQUIREMENT_STATUSES, TASK_PRIORITIES } from "@/lib/constants";
import { requirementInputSchema } from "@/lib/clients/service-requirements";
import { objectId, optionalDateString } from "./common";

export const syncRequirementsSchema = z.object({ requirements: z.array(requirementInputSchema).max(30), expectedUpdatedAt: z.string().datetime().optional() });

/** Partial edit of one requirement. Omitted fields keep their stored values; `config` merges key by key. */
export const requirementPatchSchema = z.object({
  status: z.enum(REQUIREMENT_STATUSES).optional(),
  currency: z.enum(CURRENCIES).optional(),
  proposedBudget: z.union([z.number(), z.null(), z.literal("")]).optional().transform((v) => (v === "" ? null : v)),
  adSpend: z.union([z.number(), z.null(), z.literal("")]).optional().transform((v) => (v === "" ? null : v)),
  agencyFee: z.union([z.number(), z.null(), z.literal("")]).optional().transform((v) => (v === "" ? null : v)),
  config: z.record(z.string(), z.unknown()).optional(),
  extraFields: z.array(z.unknown()).optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
});

const amount = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number().min(0, "Cannot be negative").max(1e12, "Too large").nullable());
const dateOpt = optionalDateString;

export const handoverServiceSchema = z.object({
  requirementId: objectId,
  confirmedScope: z.string().trim().min(5, "Describe the confirmed scope").max(5000),
  deliverables: z
    .array(z.object({ type: z.string().trim().min(1, "Enter a deliverable").max(80), quantity: z.coerce.number().int("Use a whole number").min(1, "At least 1").max(100000), specifications: z.string().trim().max(1000).optional().default("") }))
    .max(50)
    .default([]),
  approvedBudget: amount.default(null),
  agencyFee: amount.default(null),
  adSpend: amount.default(null),
  estimatedHours: amount.default(null),
  startDate: dateOpt,
  endDate: dateOpt,
});

const team = z.object({
  primaryPm: objectId.nullish(),
  supportingPms: z.array(objectId).max(10).optional().default([]),
  coordinator: objectId.nullish(),
  handoverNotes: z.string().trim().max(5000).optional().default(""),
  proposedHandoverDate: dateOpt,
});

export const createHandoverSchema = z
  .object({
    project: z.object({
      name: z.string().trim().min(3, "Name is too short").max(150),
      description: z.string().trim().max(5000).optional().default(""),
      startDate: dateOpt,
      endDate: dateOpt,
      priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
      currency: z.enum(CURRENCIES).default(DEFAULT_CURRENCY),
      notes: z.string().trim().max(10000).optional().default(""),
    }),
    services: z.array(handoverServiceSchema).min(1, "Select at least one approved service").max(20),
    team: team.default({ supportingPms: [], handoverNotes: "" }),
    /** Departments Sales says it needs, each with what it needs from them. Naming one creates no task. */
    departments: z.array(z.object({ department: objectId, requirements: z.string().trim().min(3, "Describe what this department needs to do").max(5000) })).max(20).optional().default([]),
    /** false saves a draft; true submits to the nominated Project Manager straight away. */
    submit: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    const { startDate, endDate } = v.project;
    if (startDate && endDate && endDate < startDate) ctx.addIssue({ code: "custom", path: ["project", "endDate"], message: "Delivery date must be on or after the start date" });
    v.services.forEach((s, i) => {
      if (s.startDate && s.endDate && s.endDate < s.startDate) ctx.addIssue({ code: "custom", path: ["services", i, "endDate"], message: "End date must be on or after the start date" });
    });
    if (v.submit && !v.team.primaryPm) ctx.addIssue({ code: "custom", path: ["team", "primaryPm"], message: "Select the primary Project Manager before submitting" });
  });
export type CreateHandoverInput = z.output<typeof createHandoverSchema>;

const reviseAmount = z.union([z.literal(""), z.null(), z.coerce.number().min(0, "Cannot be negative").max(1e12, "Too large")]).optional();

/** One service the Project Manager edited. Omitted fields keep their stored values. */
export const reviseServiceSchema = z.object({
  id: objectId,
  confirmedScope: z.string().trim().min(5, "Describe the confirmed scope").max(5000).optional(),
  deliverables: z
    .array(z.object({ id: objectId.nullish(), type: z.string().trim().min(1, "Enter a deliverable").max(80), quantity: z.coerce.number().int("Use a whole number").min(1, "At least 1").max(100000), specifications: z.string().trim().max(1000).optional().default("") }))
    .max(50)
    .optional(),
  // undefined = leave as is; "" or null = clear.
  approvedBudget: reviseAmount,
  agencyFee: reviseAmount,
  adSpend: reviseAmount,
  estimatedHours: reviseAmount,
});

export const handoverActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("nominate"), team: team.extend({ primaryPm: objectId }) }),
  /** Verifying the request onboards the client. Departments are reviewed and assigned separately, afterwards. */
  z.object({ action: z.literal("accept") }),
  /** The Project Manager corrects the scope before approving. The reason is required and shown to Sales. */
  z.object({ action: z.literal("revise"), reason: z.string().trim().min(MIN_REJECTION_REASON, `Explain what you changed and why, in at least ${MIN_REJECTION_REASON} characters`).max(1500), services: z.array(reviseServiceSchema).min(1).max(20) }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(MIN_REJECTION_REASON, `Explain why in at least ${MIN_REJECTION_REASON} characters`).max(2000) }),
]);
export type HandoverActionInput = z.output<typeof handoverActionSchema>;

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

const planDeliverable = z.object({ type: z.string().trim().min(1, "Enter a deliverable").max(80), quantity: z.coerce.number().int("Use a whole number").min(1, "At least 1").max(100000), specifications: z.string().trim().max(1000).optional().default("") });

/** The Department Head's short work request. Dates are optional while drafting. */
export const workPlanInputSchema = z.object({
  title: z.string().trim().min(3, "Enter a work title").max(200),
  description: z.string().trim().max(5000).optional().default(""),
  priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
  startDate: z.union([z.literal(""), dayString]).optional().default(""),
  endDate: z.union([z.literal(""), dayString]).optional().default(""),
  instructions: z.string().trim().max(5000).optional().default(""),
  checklist: z.array(z.string().trim().min(1).max(300)).max(30).optional().default([]),
  deliverables: z.array(planDeliverable).min(1, "Add at least one deliverable").max(50),
}).refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { path: ["endDate"], message: "Completion date can't be before the start date" });

/** The Project Manager's decision on one requested department, plus the ownership and work-plan steps. */
export const departmentActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign_head"), head: objectId }),
  z.object({ action: z.literal("plan_save"), plan: workPlanInputSchema }),
  z.object({ action: z.literal("plan_submit") }),
  z.object({ action: z.literal("plan_approve"), note: z.string().trim().max(2000).optional().default(""), delegate: z.boolean().optional().default(false), plan: workPlanInputSchema.optional() }),
  z.object({ action: z.literal("plan_reject"), reason: z.string().trim().min(MIN_REJECTION_REASON, `Explain what to change in at least ${MIN_REJECTION_REASON} characters`).max(2000) }),
  z.object({
    action: z.literal("plan_distribute"),
    assignments: z.array(z.object({
      deliverableId: objectId, assignee: objectId, deadline: dayString,
      priority: z.enum(TASK_PRIORITIES).optional(), instructions: z.string().trim().max(5000).optional().default(""),
      checklist: z.array(z.string().trim().min(1).max(300)).max(30).optional().default([]),
    })).min(1, "Assign at least one deliverable").max(50),
  }),
  z.object({ action: z.literal("approve"), note: z.string().trim().max(2000).optional().default("") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(MIN_REJECTION_REASON, `Explain why in at least ${MIN_REJECTION_REASON} characters`).max(2000) }),
  z.object({
    action: z.literal("assign"),
    assignees: z.array(objectId).min(1, "Choose who is responsible").max(10),
    quotation: z.object({ amount: z.union([z.literal(""), z.null(), z.coerce.number().min(0, "Cannot be negative").max(1e12)]).optional().transform((v) => (v === "" || v === undefined ? null : v)), currency: z.enum(CURRENCIES).default(DEFAULT_CURRENCY), note: z.string().trim().max(1000).optional().default("") }).default({ amount: null, currency: DEFAULT_CURRENCY, note: "" }),
    startDate: dayString,
    deadline: dayString,
    instructions: z.string().trim().min(3, "Add instructions for the team").max(5000),
    deliverables: z.array(z.object({ type: z.string().trim().min(1, "Enter a deliverable").max(80), quantity: z.coerce.number().int("Use a whole number").min(1, "At least 1").max(100000), specifications: z.string().trim().max(1000).optional().default("") })).max(50).optional().default([]),
  }).refine((v) => v.deadline >= v.startDate, { path: ["deadline"], message: "The deadline can't be before the start date" }),
]);
export type DepartmentActionInput = z.output<typeof departmentActionSchema>;
