import { Schema, type InferSchemaType, type Types } from "mongoose";
import { defineModel } from "./_helpers";

/**
 * A department a client's work will need, with the person who will own it. Kept on the client so Sales and
 * the Project Manager can set it up before any project exists; the handover copies it onto the project.
 */
const ClientDepartmentSchema = new Schema(
  {
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true },
    department: { type: Schema.Types.ObjectId, ref: "Department", required: true },
    requirements: { type: String, trim: true, default: "", maxlength: 5000 },
    /** Department Head (or Team Leader) responsible for this department's work. Set by the Project Manager. */
    head: { type: Schema.Types.ObjectId, ref: "User", default: null },
    headAssignedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

ClientDepartmentSchema.index({ client: 1, department: 1 }, { unique: true });

export type ClientDepartmentDoc = InferSchemaType<typeof ClientDepartmentSchema> & { _id: Types.ObjectId };
export const ClientDepartment = defineModel("ClientDepartment", ClientDepartmentSchema);
