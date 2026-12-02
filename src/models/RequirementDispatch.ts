import { Schema, type InferSchemaType, type Types } from "mongoose";
import { TASK_PRIORITIES } from "@/lib/constants";
import { defineModel } from "./_helpers";

/**
 * The Project Manager sending one service requirement to a department as a task: which department, the
 * work, checklist and timeline. A requirement can go to several departments (Social Media: 10 videos, Web: 3 pages),
 * once each: one row per requirement and department (unique), so a double click can never make two tasks.
 */
const RequirementDispatchSchema = new Schema(
  {
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true },
    requirement: { type: Schema.Types.ObjectId, ref: "ClientServiceRequirement", required: true },
    department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
    task: { type: Schema.Types.ObjectId, ref: "Task", default: null },
    /** What this department must deliver for the requirement, e.g. "10 videos" or "3 pages". */
    work: { type: String, trim: true, default: "", maxlength: 2000 },
    /** People the Project Manager picked in that department; empty = the head holds it. */
    assignees: [{ type: Schema.Types.ObjectId, ref: "User" }],
    checklist: [{ type: String, trim: true, maxlength: 300 }],
    startDate: { type: Date, default: null },
    deadline: { type: Date, default: null },
    priority: { type: String, enum: TASK_PRIORITIES, default: "MEDIUM" },
    instructions: { type: String, trim: true, default: "", maxlength: 5000 },
    sentBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

RequirementDispatchSchema.index({ requirement: 1, department: 1 }, { unique: true });
RequirementDispatchSchema.index({ client: 1 });

export type RequirementDispatchDoc = InferSchemaType<typeof RequirementDispatchSchema> & { _id: Types.ObjectId };
export const RequirementDispatch = defineModel("RequirementDispatch", RequirementDispatchSchema);
