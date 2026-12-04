import { Schema, type InferSchemaType, type Types } from "mongoose";
import { MAX_SERVICE_NAME } from "@/lib/constants";
import { defineModel } from "./_helpers";

/** A service type added by a Super Admin. The built-in ones live in code and are not stored. */
const ServiceTypeOptionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: MAX_SERVICE_NAME },
    /** Lower-cased name, so "Email Marketing" and "email marketing" cannot both exist. */
    nameKey: { type: String, required: true, unique: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export type ServiceTypeOptionDoc = InferSchemaType<typeof ServiceTypeOptionSchema> & { _id: Types.ObjectId };
export const ServiceTypeOption = defineModel("ServiceTypeOption", ServiceTypeOptionSchema);
