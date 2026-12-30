import { Schema, type InferSchemaType, type Types } from "mongoose";
import { HOLIDAY_TYPES } from "@/lib/holidays";
import { defineModel } from "./_helpers";

/**
 * One day on the company holiday calendar. `day` is the calendar day (yyyy-MM-dd) so it never shifts with time
 * zones. The same name can't be on the same day twice; a re-uploaded sheet updates the existing entry instead.
 */
const HolidaySchema = new Schema(
  {
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    /** Lower-case name, for the one-per-day rule. */
    nameKey: { type: String, required: true },
    type: { type: String, enum: HOLIDAY_TYPES, default: "OTHER" },
    /** The office is closed that day (a holiday for everyone). Others are listed for information. */
    officeClosed: { type: Boolean, default: false },
    note: { type: String, trim: true, default: "", maxlength: 300 },
    /** UPLOAD: from a sheet; MANUAL: added or last changed by hand. */
    source: { type: String, enum: ["UPLOAD", "MANUAL"], default: "MANUAL" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

HolidaySchema.index({ day: 1, nameKey: 1 }, { unique: true });

export type HolidayDoc = InferSchemaType<typeof HolidaySchema> & { _id: Types.ObjectId };
export const Holiday = defineModel("Holiday", HolidaySchema);
