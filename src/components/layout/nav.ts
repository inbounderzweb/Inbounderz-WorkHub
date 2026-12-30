import { BadgeCheck, Bell, Briefcase, CalendarHeart, FileBarChart, Building2, CheckSquare, ClipboardCheck, FolderKanban, Gauge, LayoutDashboard, ListChecks, Orbit, Settings, Ticket, UserCircle, Users, UserCheck, type LucideIcon } from "lucide-react";
import { PYCHARD_ENABLED } from "@/lib/features";
import type { Permission } from "@/lib/permissions";

export type NavItem = {
  href: string;
  label: string;
  /** One-word label for the app rail, when `label` is too long to fit under the icon. */
  short?: string;
  icon: LucideIcon;
  permission?: Permission;
  /** Shown with ANY of these. */
  anyPermission?: Permission[];
};

/** Whether the signed-in person may see a nav item (role permissions only; department modules are checked separately). */
export const navAllowed = (i: NavItem, has: (p: Permission) => boolean) =>
  (!i.permission || has(i.permission)) && (!i.anyPermission || i.anyPermission.some(has));
/** `pinned` sections sit on the app rail; the others open from its "More" button. */
export type NavSection = { label: string; pinned?: boolean; items: NavItem[] };

export const NAV: NavSection[] = [
  {
    label: "Overview",
    pinned: true,
    items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Work",
    pinned: true,
    items: [
      { href: "/my-tasks", label: "My Tasks", icon: CheckSquare, permission: "task:read" },
      { href: "/tickets", label: "Tickets", icon: Ticket, permission: "ticket:create" },
      { href: "/tickets/reviews", label: "Review queue", short: "Reviews", icon: ClipboardCheck, permission: "ticket:create" },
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
      { href: "/access-requests", label: "Access requests", short: "Access", icon: UserCheck, permission: "access:approve" },
      { href: "/departments", label: "Departments", icon: Building2, permission: "department:read" },
      { href: "/holidays", label: "Holidays", icon: CalendarHeart },
      { href: "/job-roles", label: "Job Roles", icon: BadgeCheck, permission: "department:update" },
      { href: "/workload", label: "Workload", icon: Gauge, permission: "workload:view" },
      { href: "/reports", label: "Reports", icon: FileBarChart, anyPermission: ["report:company", "report:project", "report:department"] },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/notifications", label: "Notifications", short: "Activity", icon: Bell },
      { href: "/profile", label: "My Profile", short: "Profile", icon: UserCircle },
      { href: "/settings", label: "Settings", icon: Settings, permission: "settings:manage" },
    ],
  },
];
