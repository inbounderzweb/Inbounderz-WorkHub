import { Schema, type InferSchemaType, type Types } from "mongoose";
import { defineModel } from "./_helpers";

/** When a user last opened a ticket, task, project, client, employee or department. Sidebar badges ignore items the user has seen since they last changed. */
const SeenItemSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    kind: { type: String, enum: ["ticket", "task", "project", "client", "employee", "department"], required: true },
    entity: { type: Schema.Types.ObjectId, required: true },
    at: { type: Date, default: () => new Date() },
  },
  { timestamps: false }
);

SeenItemSchema.index({ user: 1, kind: 1, entity: 1 }, { unique: true });

export type SeenItemDoc = InferSchemaType<typeof SeenItemSchema> & { _id: Types.ObjectId };
export const SeenItem = defineModel("SeenItem", SeenItemSchema);
