import { Schema, type InferSchemaType, type Types } from "mongoose";
import { OVERRIDE_EFFECTS } from "@/lib/access-rules";
import { defineModel } from "./_helpers";

/** One person's grant or restriction of one permission, on top of what their role gives. */
const UserPermissionOverrideSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    permission: { type: String, required: true, trim: true, maxlength: 60 },
    effect: { type: String, enum: OVERRIDE_EFFECTS, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 300 },
    grantedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** After this moment the override is ignored and the role setting applies again. */
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

UserPermissionOverrideSchema.index({ user: 1, permission: 1 }, { unique: true });

export type UserPermissionOverrideDoc = InferSchemaType<typeof UserPermissionOverrideSchema> & { _id: Types.ObjectId };
export const UserPermissionOverride = defineModel("UserPermissionOverride", UserPermissionOverrideSchema);
