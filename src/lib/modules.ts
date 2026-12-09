import type { Permission } from "@/lib/permissions";

/**
 * Dashboard modules a department can be given access to. Client-safe (no server imports).
 *
 * Access rule: a user's visible modules come from their PRIMARY department.
 *  - Super Admins and users without a department are never restricted.
 *  - A department that has never had modules chosen (`modules` unset) grants every module,
 *    so existing departments keep working unchanged.
 * Module access is layered ON TOP of role permissions: it can hide a screen, never grant one.
 * `permission` is what the role must also have (e.g. All Tasks needs task:manage).
 */
export const APP_MODULES = [
  { key: "dashboard", label: "Dashboard", description: "Home overview and personal stats", href: "/dashboard", permission: null },
  { key: "my-tasks", label: "My Tasks", description: "Tasks and tickets assigned to the user", href: "/my-tasks", permission: "task:read" },
  { key: "tickets", label: "Tickets", description: "Raise tickets and the review queue", href: "/tickets", permission: "ticket:create" },
  { key: "clients", label: "Clients", description: "Clients, requirements and handovers", href: "/clients", permission: "client:read" },
  { key: "projects", label: "Projects", description: "Projects, departments and work plans", href: "/projects", permission: "project:read" },
  { key: "all-tasks", label: "All Tasks", description: "Every task across visible projects", href: "/tasks", permission: "task:manage" },
  { key: "employees", label: "Employees", description: "Employee directory and profiles", href: "/employees", permission: "employee:read" },
  { key: "departments", label: "Departments", description: "Department list and details", href: "/departments", permission: "department:read" },
  { key: "job-roles", label: "Job Roles", description: "Job roles offered per department", href: "/job-roles", permission: "department:update" },
  { key: "pychard", label: "Pychard 3D", description: "Project intelligence and 3D workflow", href: "/pychard", permission: "pychard:view" },
  { key: "reports", label: "Reports", description: "Hours, projects, people, estimates and costs", href: "/reports", permission: "report:project" },
  { key: "workload", label: "Workload", description: "Team capacity and utilisation", href: "/workload", permission: "workload:view" },
  { key: "notifications", label: "Notifications", description: "In-app notification inbox", href: "/notifications", permission: null },
] as const satisfies readonly { key: string; label: string; description: string; href: string; permission: Permission | null }[];
// Settings is deliberately not a module: it is Super Admin only, and Super Admins are never restricted.

/** Keys that were once offered and may still be stored on departments; ignored when read. */
export const LEGACY_MODULE_KEYS = ["settings"] as const;

export type ModuleKey = (typeof APP_MODULES)[number]["key"];
export const MODULE_KEYS = APP_MODULES.map((m) => m.key) as [ModuleKey, ...ModuleKey[]];

/** Always reachable, whatever the department allows, so nobody is locked out of their own account. */
export const ALWAYS_ON_HREFS = ["/profile", "/forbidden"] as const;

/** `null` = unrestricted. */
export type ModuleAccess = readonly ModuleKey[] | null;

export function hasModule(access: ModuleAccess, ...anyOf: ModuleKey[]): boolean {
  if (!access) return true;
  return anyOf.some((k) => access.includes(k));
}

/**
 * Which module(s) open a nav href. Detail pages reachable from several screens list all of them:
 * a task opened from My Tasks, or a ticket assigned to the user.
 */
export function modulesForHref(href: string): ModuleKey[] | null {
  if (href === "/tickets/reviews" || href.startsWith("/tickets/reviews/")) return ["tickets"];
  if (/^\/tickets\/[^/]+/.test(href)) return ["tickets", "my-tasks"];
  if (/^\/tasks\/[^/]+/.test(href)) return ["all-tasks", "my-tasks"];
  const m = APP_MODULES.find((x) => href === x.href || href.startsWith(`${x.href}/`));
  return m ? [m.key] : null;
}

/** Where to send a user whose requested page is off: the first module they do have, else their profile. */
export function homeHref(access: ModuleAccess): string {
  if (!access) return "/dashboard";
  return APP_MODULES.find((m) => access.includes(m.key))?.href ?? "/profile";
}

/** Normalises stored values: drops unknown keys and keeps catalogue order. */
export function normaliseModules(input: readonly string[] | null | undefined): ModuleKey[] | null {
  if (!input) return null;
  return MODULE_KEYS.filter((k) => input.includes(k));
}
