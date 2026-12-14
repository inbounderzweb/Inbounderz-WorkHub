import { Schema, type InferSchemaType, type Types } from "mongoose";
import { MAX_SERVICE_NAME } from "@/lib/constants";
import { defineModel } from "./_helpers";

/**
 * A service the company offers (Social Media Marketing, Website Development, ...), managed by the Super Admin.
 *
 *  - The built-in services are created on first use as editable defaults (`isDefault`), like default departments.
 *    Their `key` is the built-in code (SMM, WEBSITE, ...); services added later use `CUSTOM:<name>`.
 *    Requirements store that key, so the key never changes.
 *  - `departments` are the departments that deliver this service. When a client approves the service, and when its
 *    project starts, only these departments' heads (and team leaders) are told, with the `checklist`.
 *  - Deleting only stops it being offered for new requirements (`isActive: false`); requirements and projects that
 *    already use it keep it, and a deleted service can be restored.
 */
const ServiceTypeOptionSchema = new Schema(
  {
    key: { type: String, trim: true },
    name: { type: String, required: true, trim: true, maxlength: MAX_SERVICE_NAME + 20 },
    /** Lower-cased name, so "Email Marketing" and "email marketing" cannot both exist. */
    nameKey: { type: String, required: true, unique: true },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    departments: [{ type: Schema.Types.ObjectId, ref: "Department" }],
    checklist: [{ type: String, trim: true, maxlength: 300 }],
    order: { type: Number, default: 100 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// Older rows (added before keys existed) get their key on first use; until then they have none.
ServiceTypeOptionSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });

export type ServiceTypeOptionDoc = InferSchemaType<typeof ServiceTypeOptionSchema> & { _id: Types.ObjectId };
export const ServiceTypeOption = defineModel("ServiceTypeOption", ServiceTypeOptionSchema);
