import { z } from "zod";
import { TASK_PRIORITIES } from "@/lib/constants";
import { objectId, optionalDateString, optionalObjectId } from "./common";

/**
 * Quick work: a small one-off job. Goes into an existing project, or a new small project made on the spot,
 * and becomes one task for the chosen service, department and (optionally) employee.
 */
export const quickWorkSchema = z
  .object({
    projectMode: z.enum(["EXISTING", "NEW"]),
    project: optionalObjectId,
    projectName: z.string().trim().max(150).optional().default(""),
    clientRef: optionalObjectId,
    title: z.string().trim().min(2, "Say what the work is").max(200),
    serviceType: z.string().trim().min(1, "Pick a service").max(120),
    department: objectId,
    owner: optionalObjectId,
    dueDate: optionalDateString,
    priority: z.enum(TASK_PRIORITIES).default("MEDIUM"),
    description: z.string().trim().max(5000).optional().default(""),
  })
  .superRefine((v, ctx) => {
    if (v.projectMode === "EXISTING" && !v.project) ctx.addIssue({ code: "custom", path: ["project"], message: "Pick a project" });
    if (v.projectMode === "NEW" && v.projectName.length < 3) ctx.addIssue({ code: "custom", path: ["projectName"], message: "Give the new project a name (3+ characters)" });
  });
export type QuickWorkInput = z.input<typeof quickWorkSchema>;
export type QuickWorkData = z.output<typeof quickWorkSchema>;
