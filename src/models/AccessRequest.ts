import { Schema, type InferSchemaType, type Types } from "mongoose";
import { defineModel } from "./_helpers";

export const ACCESS_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;

/**
 * Someone who signed in with Google but has no account. They are kept HERE, not in `users`,
 * so a stranger can never show up in the employee directory, pickers, search, reports or
 * workload. Approving a request is what creates the real user.
 */
const AccessRequestSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    name: { type: String, trim: true, default: "", maxlength: 120 },
    picture: { type: String, default: "", maxlength: 500 },
    googleId: { type: String, default: "", maxlength: 100 },
    status: { type: String, enum: ACCESS_REQUEST_STATUSES, default: "PENDING" },
    attempts: { type: Number, default: 1 },
    lastAttemptAt: { type: Date, default: Date.now },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, default: null },
    reason: { type: String, trim: true, default: "", maxlength: 300 },
    user: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

AccessRequestSchema.index({ email: 1 }, { unique: true });
AccessRequestSchema.index({ status: 1, lastAttemptAt: -1 });

export type AccessRequestDoc = InferSchemaType<typeof AccessRequestSchema> & { _id: Types.ObjectId };
export const AccessRequest = defineModel("AccessRequest", AccessRequestSchema);
