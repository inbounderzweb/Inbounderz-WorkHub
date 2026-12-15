import { Schema, type InferSchemaType, type Types } from "mongoose";
import { CUSTOM_FIELD_TYPES } from "@/lib/clients/custom-fields";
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
 *  - `fields` are extra requirement fields Sales fills in for this service (see lib/clients/custom-fields.ts).
 *    Values live in the requirement's config under `cf_<id>`; the id never changes.
 *  - Deleting only stops it being offered for new requirements (`isActive: false`); requirements and projects that
 *    already use it keep it, and a deleted service can be restored.
 */
/** One custom requirement field (also used for fields added on a single client's requirement). */
export const CustomFieldSchema = new Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    type: { type: String, enum: CUSTOM_FIELD_TYPES, required: true },
    options: [{ type: String, trim: true, maxlength: 80 }],
    required: { type: Boolean, default: false },
    help: { type: String, trim: true, default: "", maxlength: 200 },
  },
  { _id: false }
);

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
    fields: [CustomFieldSchema],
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
