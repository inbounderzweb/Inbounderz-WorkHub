import { BadgeCheck, Bell, Briefcase, FileBarChart, Building2, CheckSquare, ClipboardCheck, FolderKanban, Gauge, LayoutDashboard, ListChecks, Orbit, Settings, Ticket, UserCircle, Users, UserCheck, type LucideIcon } from "lucide-react";
import { PYCHARD_ENABLED } from "@/lib/features";
import type { Permission } from "@/lib/permissions";

export type NavItem = { href: string; label: string; icon: LucideIcon; permission?: Permission; /** Shown with ANY of these. */ anyPermission?: Permission[] };

/** Whether the signed-in person may see a nav item (role permissions only; department modules are checked separately). */
export const navAllowed = (i: NavItem, has: (p: Permission) => boolean) =>
  (!i.permission || has(i.permission)) && (!i.anyPermission || i.anyPermission.some(has));
export type NavSection = { label: string; items: NavItem[] };

export const NAV: NavSection[] = [
  {
    label: "Overview",
    items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Work",
    items: [
      { href: "/my-tasks", label: "My Tasks", icon: CheckSquare, permission: "task:read" },
      { href: "/tickets", label: "Tickets", icon: Ticket, permission: "ticket:create" },
      { href: "/tickets/reviews", label: "Review queue", icon: ClipboardCheck, permission: "ticket:create" },
      { href: "/clients", label: "Clients", icon: Briefcase, permission: "client:read" },
      { href: "/projects", label: "Projects", icon: FolderKanban, permission: "project:read" },
      { href: "/tasks", label: "All Tasks", icon: ListChecks, permission: "task:manage" },
      // Hidden while the feature is switched off (lib/features.ts).
      ...(PYCHARD_ENABLED ? [{ href: "/pychard", label: "Pychard 3D", icon: Orbit, permission: "pychard:view" } satisfies NavItem] : []),
    ],
  },
  {
    label: "Organization",
    items: [
      { href: "/employees", label: "Employees", icon: Users, permission: "employee:read" },
      { href: "/access-requests", label: "Access requests", icon: UserCheck, permission: "access:approve" },
      { href: "/departments", label: "Departments", icon: Building2, permission: "department:read" },
      { href: "/job-roles", label: "Job Roles", icon: BadgeCheck, permission: "department:update" },
      { href: "/workload", label: "Workload", icon: Gauge, permission: "workload:view" },
      { href: "/reports", label: "Reports", icon: FileBarChart, anyPermission: ["report:company", "report:project", "report:department"] },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/notifications", label: "Notifications", icon: Bell },
      { href: "/profile", label: "My Profile", icon: UserCircle },
      { href: "/settings", label: "Settings", icon: Settings, permission: "settings:manage" },
    ],
  },
];
