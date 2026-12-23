import { z } from "zod";
import { DEPARTMENT_STATUSES, MAX_JOB_ROLES, MAX_JOB_ROLE_NAME } from "@/lib/constants";
import { MODULE_KEYS } from "@/lib/modules";
import { objectId, optionalObjectId } from "./common";

/** Field definitions without defaults, so partial (PATCH) parsing never injects values. */
const departmentFields = {
  name: z.string().trim().min(2, "Name is too short").max(100),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, "Use 2–12 characters")
    .max(12, "Use 2–12 characters")
    .regex(/^[A-Z0-9-]+$/, "Letters, numbers and dashes only"),
  description: z.string().trim().max(1000),
  jobRoles: z
    .array(z.string().trim().max(MAX_JOB_ROLE_NAME, `Keep each job role under ${MAX_JOB_ROLE_NAME} characters`))
    .max(MAX_JOB_ROLES, `Up to ${MAX_JOB_ROLES} job roles`)
    // Drops blank rows and case-insensitive repeats, keeping the order entered.
    .transform((roles) => [...new Map(roles.filter(Boolean).map((r) => [r.toLowerCase(), r])).values()]),
  head: optionalObjectId,
  /** One team leader per department; remove the current one before assigning another. */
  teamLeaders: z.array(objectId).max(1, "Only one team leader is allowed per department. Remove the current one first."),
  /** One project manager per department; remove the current one before assigning another. */
  projectManagers: z.array(objectId).max(1, "Only one project manager is allowed per department. Remove the current one first."),
  status: z.enum(DEPARTMENT_STATUSES),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Invalid color"),
  /** Dashboard modules employees of this department can see. */
  modules: z.array(z.enum(MODULE_KEYS)).max(MODULE_KEYS.length).transform((m) => MODULE_KEYS.filter((k) => m.includes(k))),
};

export const departmentBaseSchema = z.object({
  ...departmentFields,
  description: departmentFields.description.optional().default(""),
  jobRoles: departmentFields.jobRoles.optional().default([]),
  teamLeaders: departmentFields.teamLeaders.optional().default([]),
  projectManagers: departmentFields.projectManagers.optional().default([]),
  status: departmentFields.status.default("ACTIVE"),
  color: departmentFields.color.optional().default("#16a34a"),
  modules: departmentFields.modules.optional().default([...MODULE_KEYS]),
});

export const createDepartmentSchema = departmentBaseSchema;
export type CreateDepartmentInput = z.input<typeof createDepartmentSchema>;

export const updateDepartmentSchema = z.object(departmentFields).partial();

export const departmentMembersSchema = z.object({
  add: z.array(objectId).max(200).optional().default([]),
  remove: z.array(objectId).max(200).optional().default([]),
});

export const departmentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
  q: z.string().trim().max(100).optional().default(""),
  status: z.union([z.literal(""), z.enum(DEPARTMENT_STATUSES)]).optional().default(""),
  all: z
    .union([z.literal("1"), z.literal("true"), z.literal("")])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  /** Task form picker: every active department, regardless of which ones the viewer belongs to. */
  forTasks: z
    .union([z.literal("1"), z.literal("true"), z.literal("")])
    .optional()
    .transform((v) => v === "1" || v === "true"),
});
