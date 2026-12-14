import { Schema, type InferSchemaType, type Types } from "mongoose";
import { CURRENCIES, DEFAULT_CURRENCY } from "@/lib/constants";
import { defineModel } from "./_helpers";

/**
 * What one hour of a person's time costs the company, from a date onwards. Rates are never overwritten: a raise
 * is a new row with a later `effectiveFrom`, so last year's reports keep last year's cost. A time entry is costed
 * at the rate in effect on the day it started. Only people with `report:financials` see these.
 */
const CostRateSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    hourlyCost: { type: Number, min: 0, max: 1_000_000, required: true },
    currency: { type: String, enum: CURRENCIES, default: DEFAULT_CURRENCY },
    effectiveFrom: { type: Date, required: true },
    note: { type: String, trim: true, default: "", maxlength: 300 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

CostRateSchema.index({ user: 1, effectiveFrom: -1 });
CostRateSchema.index({ user: 1, effectiveFrom: 1 }, { unique: true });

export type CostRateDoc = InferSchemaType<typeof CostRateSchema> & { _id: Types.ObjectId };
export const CostRate = defineModel("CostRate", CostRateSchema);
