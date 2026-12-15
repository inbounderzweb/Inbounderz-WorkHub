import { Schema, type InferSchemaType, type Types } from "mongoose";
import { CONTENT_PLATFORMS, CONTENT_STATUSES } from "@/lib/content-calendar";
import { defineModel } from "./_helpers";

/** One planned post (poster, reel, ...) on a project's content calendar. */
const ContentItemSchema = new Schema(
  {
    project: { type: Schema.Types.ObjectId, ref: "Project", required: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    notes: { type: String, trim: true, default: "", maxlength: 2000 },
    platforms: [{ type: String, enum: CONTENT_PLATFORMS }],
    /** Calendar day the post goes out, "yyyy-MM-dd". */
    date: { type: String, required: true },
    /** Optional "HH:mm". */
    time: { type: String, default: "" },
    /** The people mentioned: they get the reminders. */
    people: [{ type: Schema.Types.ObjectId, ref: "User" }],
    remindDaysBefore: { type: Number, min: 0, max: 30, default: 1 },
    /** First day reminders show: `date` minus `remindDaysBefore`. */
    remindOn: { type: String, required: true },
    status: { type: String, enum: CONTENT_STATUSES, default: "PLANNED" },
    /** Flagged by whoever planned it; shown with a red badge everywhere. */
    important: { type: Boolean, default: false },
    postedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** The ticket raised to get this post made, if any. */
    ticket: { type: Schema.Types.ObjectId, ref: "Ticket", default: null },
    /** "<user>:<kind>:<date>" for each bell notification already sent, so each is sent once. */
    remindersSent: { type: [String], default: [] },
  },
  { timestamps: true }
);

ContentItemSchema.index({ project: 1, date: 1 });
ContentItemSchema.index({ people: 1, status: 1, remindOn: 1 });

export type ContentItemDoc = InferSchemaType<typeof ContentItemSchema> & { _id: Types.ObjectId };
export const ContentItem = defineModel("ContentItem", ContentItemSchema);
