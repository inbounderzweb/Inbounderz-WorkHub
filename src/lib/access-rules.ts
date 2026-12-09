import { LOCKED_PERMISSIONS, PERMISSIONS, type Permission } from "./permissions";
import type { RoleKey } from "./constants";

/** Client-safe rules for combining a role's permissions with one person's individual overrides. */

export const OVERRIDE_EFFECTS = ["allow", "deny"] as const;
export type OverrideEffect = (typeof OVERRIDE_EFFECTS)[number];

export type OverrideRule = { permission: string; effect: OverrideEffect; expiresAt?: Date | string | null };

export type AccessSource = "ROLE" | "GRANTED" | "RESTRICTED" | "NONE";

export const ACCESS_SOURCE_LABELS: Record<AccessSource, string> = {
  ROLE: "Role inherited",
  GRANTED: "Individually granted",
  RESTRICTED: "Individually restricted",
  NONE: "Not assigned",
};

/** Listed in the catalogue but not checked anywhere yet, so an individual setting would do nothing. */
export const UNENFORCED_PERMISSIONS: readonly Permission[] = [
  "employee:assign-role",
  "department:assign-head",
  "daily-update:submit",
];

/** Where an individual grant is still limited by a rule based on role or ownership. Shown next to the permission. */
export const GRANT_LIMITS: Partial<Record<Permission, string>> = {
  "report:project": "Only projects they manage (company-wide needs View company-wide reports).",
  "report:department": "Only departments they head or lead.",
  "report:financials": "Adds money to the reports they can already open. Changing cost rates stays Super Admin only.",
  "employee:read": "Shows their own department only (Project Managers see everyone).",
  "employee:create": "A grant only works for Project Managers and Department Heads.",
  "employee:update": "A grant only works for Project Managers, and Department Heads within departments they head.",
  "employee:status": "Also needs Edit employee details, with the same limits.",
  "department:delete": "A grant applies to every department.",
  "department:manage-members": "A grant applies to every department.",
  "department:update": "A grant has no effect: only a Super Admin can edit a department.",
  "department:assign-leaders": "A grant only works for the head of that department.",
  "task:review": "Controls the review counter only. Who can approve a task depends on project and department roles.",
  "client:update": "Non-sales, non-PM staff can edit only clients they own, and also need Create clients.",
  "pychard:view": "Still limited to projects the person can already see.",
  "pychard:contributions": "Limited to employees in departments they can see in Pychard. Everyone sees their own.",
  "pychard:workload": "Also needs View team workload, with the same limits as the Workload page.",
  "pychard:manage-stages": "Only on projects the person manages.",
};

export const isOverridable = (p: string): p is Permission =>
  p in PERMISSIONS && !LOCKED_PERMISSIONS.includes(p as Permission) && !UNENFORCED_PERMISSIONS.includes(p as Permission);

export const isActiveOverride = (o: OverrideRule, now = new Date()) => !o.expiresAt || new Date(o.expiresAt) > now;

/**
 * Effective permissions of one person: role permissions, minus individual denies, plus individual allows.
 * Deny wins. Expired and unusable overrides are ignored. Super Admin is a fixed system role and takes no overrides.
 */
export function applyOverrides(role: RoleKey, rolePermissions: readonly Permission[], overrides: readonly OverrideRule[], now = new Date()): Permission[] {
  const set = new Set<Permission>(rolePermissions);
  if (role === "SUPER_ADMIN") return [...set];
  const active = overrides.filter((o) => isOverridable(o.permission) && isActiveOverride(o, now));
  for (const o of active) if (o.effect === "allow") set.add(o.permission as Permission);
  for (const o of active) if (o.effect === "deny") set.delete(o.permission as Permission);
  return [...set];
}

export function accessSource(inRole: boolean, override: OverrideEffect | null): AccessSource {
  if (override === "deny") return "RESTRICTED";
  if (override === "allow") return "GRANTED";
  return inRole ? "ROLE" : "NONE";
}
