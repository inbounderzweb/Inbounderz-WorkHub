import { z } from "zod";
import { ROLE_KEYS } from "@/lib/constants";
import { optionalObjectId } from "./common";

export const approveAccessSchema = z.object({
  role: z.enum(ROLE_KEYS, "Select a role"),
  department: optionalObjectId,
});
export type ApproveAccessInput = z.input<typeof approveAccessSchema>;

export const rejectAccessSchema = z.object({ reason: z.string().trim().max(300).optional().default("") });

export const accessListQuerySchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional().default("PENDING"),
});
