import { Schema, type InferSchemaType, type Types } from "mongoose";
import { CURRENCIES, DEFAULT_CURRENCY, DEPARTMENT_ASSIGNMENT_STATUSES, DEPARTMENT_REVIEW_STATUSES, TASK_PRIORITIES, WORK_PLAN_STATUSES } from "@/lib/constants";
import { defineModel } from "./_helpers";

/**
 * One department the Sales team asked for on a project. Naming a department only creates this row and an
 * informational notification: it never creates a task. The Project Manager reviews the row (approve /
 * reject), then assigns it, and only that assignment creates the Task (`task`), so the three things stay
 * separate: the request (this row), the PM's decision, and the work (the task, with its own status).
 */
const ProjectDepartmentSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
    /** What Sales needs from this department. */
    requirements: { type: String, trim: true, required: true, maxlength: 5000 },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },

    /** Project-level Department Head. Falls back to the department's own head when not set. */
    head: { type: Schema.Types.ObjectId, ref: "User", default: null },
    headAssignedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    headAssignedAt: { type: Date, default: null },

    /** The Department Head's work plan. A submission for approval, not a task: tasks exist only once the Project Manager distributes it. */
    workPlan: {
      status: { type: String, enum: [...WORK_PLAN_STATUSES, null], default: null },
      title: { type: String, trim: true, default: "", maxlength: 200 },
      description: { type: String, trim: true, default: "", maxlength: 5000 },
      priority: { type: String, enum: TASK_PRIORITIES, default: "MEDIUM" },
      startDate: { type: Date, default: null },
      endDate: { type: Date, default: null },
      instructions: { type: String, trim: true, default: "", maxlength: 5000 },
      checklist: [{ type: String, trim: true, maxlength: 300 }],
      deliverables: {
        type: [new Schema({
          type: { type: String, trim: true, required: true, maxlength: 80 },
          quantity: { type: Number, min: 1, required: true },
          specifications: { type: String, trim: true, default: "", maxlength: 1000 },
          assignee: { type: Schema.Types.ObjectId, ref: "User", default: null },
          deadline: { type: Date, default: null },
          task: { type: Schema.Types.ObjectId, ref: "Task", default: null },
        })],
        default: [],
      },
      note: { type: String, trim: true, default: "", maxlength: 2000 },
      /** The Project Manager lets the Department Head distribute the approved plan. */
      delegated: { type: Boolean, default: false },
      submittedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
      submittedAt: { type: Date, default: null },
      approvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
      approvedAt: { type: Date, default: null },
      completedNotified: { type: Boolean, default: false },
    },

    review: {
      status: { type: String, enum: DEPARTMENT_REVIEW_STATUSES, default: "PENDING" },
      note: { type: String, trim: true, default: "", maxlength: 2000 },
      by: { type: Schema.Types.ObjectId, ref: "User", default: null },
      at: { type: Date, default: null },
    },

    assignment: {
      status: { type: String, enum: DEPARTMENT_ASSIGNMENT_STATUSES, default: "NOT_ASSIGNED" },
      /** The first person is the task owner; the rest collaborate. */
      assignees: [{ type: Schema.Types.ObjectId, ref: "User" }],
      instructions: { type: String, trim: true, default: "", maxlength: 5000 },
      deliverables: {
        type: [new Schema({ type: { type: String, trim: true, required: true, maxlength: 80 }, quantity: { type: Number, min: 1, required: true }, specifications: { type: String, trim: true, default: "", maxlength: 1000 } }, { _id: false })],
        default: [],
      },
      startDate: { type: Date, default: null },
      deadline: { type: Date, default: null },
      by: { type: Schema.Types.ObjectId, ref: "User", default: null },
      at: { type: Date, default: null },
    },

    /** Department cost estimate approved by the Project Manager, where one applies. */
    quotation: {
      amount: { type: Number, min: 0, default: null },
      currency: { type: String, enum: CURRENCIES, default: DEFAULT_CURRENCY },
      note: { type: String, trim: true, default: "", maxlength: 1000 },
    },

    /** Set once, by the assignment. A sparse unique index makes a second task for the same row impossible. */
    task: { type: Schema.Types.ObjectId, ref: "Task", default: null },

    events: [
      {
        _id: false,
        at: { type: Date, default: () => new Date() },
        actor: { type: Schema.Types.ObjectId, ref: "User", default: null },
        action: { type: String, required: true },
        note: { type: String, default: "", maxlength: 2000 },
      },
    ],
  },
  { timestamps: true }
);

ProjectDepartmentSchema.index({ project: 1, department: 1 }, { unique: true });
ProjectDepartmentSchema.index({ department: 1, "assignment.status": 1 });
ProjectDepartmentSchema.index({ "workPlan.deliverables.task": 1 }, { unique: true, partialFilterExpression: { "workPlan.deliverables.task": { $type: "objectId" } } });
ProjectDepartmentSchema.index({ head: 1 });
ProjectDepartmentSchema.index({ task: 1 }, { unique: true, partialFilterExpression: { task: { $type: "objectId" } } });

export type ProjectDepartmentDoc = InferSchemaType<typeof ProjectDepartmentSchema> & { _id: Types.ObjectId };
export const ProjectDepartment = defineModel("ProjectDepartment", ProjectDepartmentSchema);
