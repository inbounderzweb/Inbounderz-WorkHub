import { z } from "zod";
import { ROLE_KEYS, USER_STATUSES } from "@/lib/constants";
import { isOverridable } from "@/lib/access-rules";
import type { Permission } from "@/lib/permissions";

const reason = z.string().trim().min(3, "Give a reason for this change").max(300);

export const setUserPermissionSchema = z.object({
  permission: z.string().refine((p): p is Permission => isOverridable(p), "This permission can't be set for one person"),
  /** "inherit" removes the individual setting. */
  effect: z.enum(["allow", "deny", "inherit"]),
  reason,
  expiresAt: z.iso.datetime().nullable().optional(),
});

export const resetUserPermissionsSchema = z.object({ reason });

export const userAccessListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(15),
  q: z.string().trim().max(100).optional().default(""),
  department: z.union([z.literal(""), z.string().regex(/^[a-f\d]{24}$/i)]).optional().default(""),
  role: z.union([z.literal(""), z.enum(ROLE_KEYS)]).optional().default(""),
  status: z.union([z.literal(""), z.enum(USER_STATUSES)]).optional().default(""),
  custom: z.enum(["", "yes", "no"]).optional().default(""),
});
