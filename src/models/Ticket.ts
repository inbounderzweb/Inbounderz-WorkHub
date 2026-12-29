import { Schema, type InferSchemaType, type Types } from "mongoose";
import { REVIEW_STATUSES, TASK_PRIORITIES, TICKET_ROUTINGS, TICKET_STATUSES } from "@/lib/constants";
import { defineModel } from "./_helpers";

const wholeNumber = { validator: Number.isInteger, message: "Must be a whole number" };

/**
 * One requested output ("2 Videos"). Embedded: it belongs to exactly one ticket, the list is
 * bounded, and it must change atomically with the ticket's status. The subdocument `_id` is the
 * stable reference other records (tasks) can point at. Status is derived, see lib/deliverables.ts.
 */
const DeliverableSchema = new Schema(
  {
    type: { type: String, required: true, trim: true, maxlength: 60 },
    quantity: { type: Number, required: true, min: 1, max: 1000, validate: wholeNumber },
    specifications: { type: String, trim: true, default: "", maxlength: 2000 },
    /** Reported by the assignee. Never above `quantity`. */
    completedQuantity: { type: Number, min: 0, default: 0, validate: wholeNumber },
    /** Confirmed by the reviewer. Never above `completedQuantity`. */
    verifiedQuantity: { type: Number, min: 0, default: 0, validate: wholeNumber },
  },
  { _id: true }
);

const TimeLogSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, required: true },
    seconds: { type: Number, min: 0, required: true },
    pauseReason: { type: String, trim: true, default: "", maxlength: 500 },
    endKind: { type: String, enum: ["PAUSED", "AUTO"], default: "PAUSED" },
    /** Set when someone corrects the times afterwards; `originalSeconds` keeps what the timer recorded. */
    editedAt: { type: Date, default: null },
    editedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    editReason: { type: String, trim: true, default: "", maxlength: 500 },
    originalSeconds: { type: Number, min: 0, default: null },
    /** Typed in by hand rather than recorded by the timer. */
    addedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { _id: true }
);

const ReviewCommentSchema = new Schema(
  {
    author: { type: Schema.Types.ObjectId, ref: "User", required: true },
    decision: { type: String, enum: ["APPROVED", "CHANGES_REQUESTED"], required: true },
    comment: { type: String, trim: true, default: "", maxlength: 2000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true }
);

/** One entry per reviewer assignment / reassignment. Append-only. */
const ReviewHistorySchema = new Schema(
  {
    previousReviewer: { type: Schema.Types.ObjectId, ref: "User", default: null },
    newReviewer: { type: Schema.Types.ObjectId, ref: "User", required: true },
    changedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    reason: { type: String, trim: true, default: "", maxlength: 2000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: true }
);

const TicketSchema = new Schema(
  {
    /** Unique human-readable number (TKT-00001). */
    ticketNumber: { type: String, required: true, trim: true, uppercase: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, default: "", maxlength: 10000 },
    category: { type: String, trim: true, default: "Other", maxlength: 60 },
    priority: { type: String, enum: TASK_PRIORITIES, default: "MEDIUM" },
    status: { type: String, enum: TICKET_STATUSES, default: "PENDING_APPROVAL" },

    /** Optional work context: the project this ticket belongs to and the task it sits under. */
    project: { type: Schema.Types.ObjectId, ref: "Project", default: null },
    task: { type: Schema.Types.ObjectId, ref: "Task", default: null },
    /** True when `task` was created from this ticket because the requester picked a project but no task. */
    taskAutoCreated: { type: Boolean, default: false },

    requestingDepartment: { type: Schema.Types.ObjectId, ref: "Department", default: null },
    targetDepartment: { type: Schema.Types.ObjectId, ref: "Department", required: true },
    /** Other departments that also work on / support this ticket (e.g. Graphic Design). */
    additionalDepartments: [{ type: Schema.Types.ObjectId, ref: "Department" }],
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** Selected reviewer. Null keeps the department's default Project Manager routing. */
    projectManager: { type: Schema.Types.ObjectId, ref: "User", default: null },
    /** DIRECT = assigned straight to `suggestedEmployee` without approval; PROJECT_MANAGER = PM approves. Null on older tickets. */
    routing: { type: String, enum: TICKET_ROUTINGS, default: null },

    /** PM routing: a hint for the Project Manager only. DIRECT routing: the employee the ticket is assigned to. */
    suggestedEmployee: { type: Schema.Types.ObjectId, ref: "User", default: null },
    referenceLinks: [{ type: String, trim: true, maxlength: 500 }],
    /** Requested outputs with quantities. Empty on older tickets, which keep working as before. */
    deliverables: { type: [DeliverableSchema], default: [] },
    dueDate: { type: Date, default: null },

    // Triage (Project Manager)
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    decisionReason: { type: String, trim: true, default: "", maxlength: 2000 },
    clarificationRequest: { type: String, trim: true, default: "", maxlength: 2000 },

    // Assignment
    assignee: { type: Schema.Types.ObjectId, ref: "User", default: null },
    assignedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    assignedAt: { type: Date, default: null },
    estimatedHours: { type: Number, min: 0, default: null },
    expectedCompletion: { type: Date, default: null },

    /**
     * Manager-defined order inside the assignee's queue (1 = work on this first). Independent of
     * `priority`: changing one never changes the other. `queueId` is the assignee whose queue the rank belongs to.
     */
    queueId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    priorityRank: { type: Number, min: 1, default: null },
    reorderedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reorderedAt: { type: Date, default: null },

    /**
     * Independent reviewer of the finished work, chosen by the Project Manager. `assignee` is the executor
     * ("assignedTo"). Null = legacy ticket: the requester reviews the deliverable.
     */
    assignedReviewer: { type: Schema.Types.ObjectId, ref: "User", default: null },
    /** Extra reviewers the Project Manager added. The ticket closes only when the primary reviewer and every one of these approved. */
    coReviewers: { type: [Schema.Types.ObjectId], ref: "User", default: [] },
    /** Reviewers who approved in the current review round; cleared on changes requested or resubmission. */
    reviewApprovals: { type: [Schema.Types.ObjectId], ref: "User", default: [] },
    reviewStatus: { type: String, enum: REVIEW_STATUSES, default: "NONE" },
    /** Who decided the latest review (`reviewedBy` above is the triaging Project Manager). */
    reviewDecidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewDecidedAt: { type: Date, default: null },
    reviewComments: { type: [ReviewCommentSchema], default: [] },
    reviewHistory: { type: [ReviewHistorySchema], default: [] },

    /** Work timer. `totalSeconds` = closed sessions; a running session adds (now - startedAt). */
    timer: {
      running: { type: Boolean, default: false },
      startedAt: { type: Date, default: null },
      by: { type: Schema.Types.ObjectId, ref: "User", default: null },
      totalSeconds: { type: Number, min: 0, default: 0 },
    },
    timeLog: { type: [TimeLogSchema], default: [] },

    // Delivery
    startedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    submissionNote: { type: String, trim: true, default: "", maxlength: 2000 },
    completedAt: { type: Date, default: null },

    // Deadline reminders already sent
    dueSoonNotified: { type: Boolean, default: false },
    overdueNotified: { type: Boolean, default: false },
  },
  { timestamps: true }
);

TicketSchema.index({ ticketNumber: 1 }, { unique: true });
TicketSchema.index({ createdBy: 1, status: 1 });
TicketSchema.index({ assignee: 1, status: 1 });
TicketSchema.index({ queueId: 1, priorityRank: 1 });
TicketSchema.index({ assignee: 1, assignedAt: 1 });
TicketSchema.index({ targetDepartment: 1, status: 1 });
TicketSchema.index({ additionalDepartments: 1, status: 1 });
TicketSchema.index({ assignedReviewer: 1, reviewStatus: 1 });
TicketSchema.index({ reviewStatus: 1, submittedAt: 1 });
TicketSchema.index({ projectManager: 1, status: 1 });
TicketSchema.index({ project: 1 });
TicketSchema.index({ task: 1 });
// Pychard live updates: "has any ticket changed since …".
TicketSchema.index({ updatedAt: -1 });
TicketSchema.index({ requestingDepartment: 1, status: 1 });
TicketSchema.index({ status: 1, dueDate: 1 });

export type TicketDoc = InferSchemaType<typeof TicketSchema> & { _id: Types.ObjectId };
export const Ticket = defineModel("Ticket", TicketSchema);
