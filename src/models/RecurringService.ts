import { Schema, type InferSchemaType, type Types } from "mongoose";
import { TASK_PRIORITIES } from "@/lib/constants";
import { MAX_RECURRING_MONTHS, RECURRING_DURATION_TYPES, RECURRING_FREQUENCIES, RECURRING_STATUSES } from "@/lib/recurring";
import { defineModel } from "./_helpers";

/**
 * A deliverable a client needs every month (e.g. "Social Media Poster Design"). This is only the
 * configuration: each month's work is an ordinary Task with `recurringService` and `period` set, so
 * the existing assignment, submission, review, timer and activity workflow applies to it unchanged.
 * One-time deliverables don't use this at all — they stay plain tasks.
 *
 * See lib/recurring.ts for how months are scheduled and generated.
 */
const RecurringServiceSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    /** The confirmed project service this delivers, when it came from onboarding. Optional. */
    projectService: { type: Schema.Types.ObjectId, ref: "ProjectService", default: null },
    /** The department that does the work; every month's task belongs to it. */
    department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    /** What to deliver each month; copied into every generated task's description. */
    instructions: { type: String, trim: true, default: "", maxlength: 5000 },
    /** Checklist copied into every month's task. */
    checklist: [{ type: String, trim: true, maxlength: 300 }],
    frequency: { type: String, enum: RECURRING_FREQUENCIES, default: "MONTHLY" },
    durationType: { type: String, enum: RECURRING_DURATION_TYPES, required: true },
    /** Number of months for FIXED; null for UNLIMITED. Never 0: an empty duration means UNLIMITED. */
    durationMonths: { type: Number, min: 1, max: MAX_RECURRING_MONTHS, default: null },
    /** First month, "yyyy-MM". */
    startPeriod: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    /** Optional overrides for month 1 only ("yyyy-MM-dd"); later months use the 1st and `deliveryDay`. */
    firstStartDate: { type: String, default: null },
    firstDueDate: { type: String, default: null },
    /** Day of the month each instance is due (1–31, clamped to the month's length). */
    deliveryDay: { type: Number, min: 1, max: 31, required: true },
    priority: { type: String, enum: TASK_PRIORITIES, default: "MEDIUM" },
    /** Owner of new months. Null = the department head assigns each month. */
    owner: { type: Schema.Types.ObjectId, ref: "User", default: null },
    /** Added as a collaborator on every month, to cover for the owner. */
    backupOwner: { type: Schema.Types.ObjectId, ref: "User", default: null },
    status: { type: String, enum: RECURRING_STATUSES, default: "ACTIVE" },
    /** Last month generated, "yyyy-MM". The sweep only ever moves forward from here. */
    generatedThrough: { type: String, default: null },
    /** Set once the "service ending soon" notice went out. */
    endingSoonNotified: { type: Boolean, default: false },
    pausedAt: { type: Date, default: null },
    /** When and by whom the service stopped (cancelled, ended, or closed with its project). */
    endedAt: { type: Date, default: null },
    endedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    endReason: { type: String, trim: true, default: "", maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

RecurringServiceSchema.index({ project: 1, createdAt: 1 });
RecurringServiceSchema.index({ status: 1, durationType: 1 });
RecurringServiceSchema.index({ owner: 1, status: 1 });

export type RecurringServiceDoc = InferSchemaType<typeof RecurringServiceSchema> & { _id: Types.ObjectId };
export const RecurringService = defineModel("RecurringService", RecurringServiceSchema);
