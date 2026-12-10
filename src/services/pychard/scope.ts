import "server-only";
import type { Types } from "mongoose";
import { endOfDay, format, parseISO, startOfDay, subDays } from "date-fns";
import type { CurrentUser } from "@/lib/auth/current-user";
import { forbidden, notFound } from "@/lib/api";
import { PYCHARD_ENABLED } from "@/lib/features";
import { hasPermission } from "@/lib/permissions";
import type { PychardFilterInput } from "@/lib/validations/pychard";
import { Project, ProjectMember, Task } from "@/models";
import type { PychardCan } from "@/types/pychard";
import { accessContext, canManageProject, projectVisibilityFilter, type AccessContext } from "../access";
import { oid, type Filter } from "../scope";

/**
 * What one person may see in Pychard, worked out once per request. Every Pychard query is built from this,
 * so the API can't return more than the person could already open elsewhere in the app:
 *
 *  - Projects: exactly the projects visible on the Projects page (services/access.ts).
 *  - Departments: every department with `pychard:all-departments`; otherwise the ones they belong to,
 *    head or lead.
 *  - Sections: one permission each (see lib/permissions.ts, "pychard:*").
 */
export type PychardScope = {
  user: CurrentUser;
  ctx: AccessContext;
  /** null = every project (Super Admin). */
  projectIds: Types.ObjectId[] | null;
  /** null = every department. */
  departments: Set<string> | null;
  can: PychardCan;
};

export async function pychardScope(user: CurrentUser): Promise<PychardScope> {
  // Every Pychard API call starts here, so this one check hides all of them while the feature is off.
  if (!PYCHARD_ENABLED) throw notFound("Not found");
  if (!hasPermission(user, "pychard:view")) throw forbidden("You don't have access to Pychard 3D");
  const ctx = await accessContext(user);
  const projectIds = ctx.isAdmin ? null : ((await Project.find(projectVisibilityFilter(ctx)).distinct("_id")) as Types.ObjectId[]);
  const allDepartments = ctx.isAdmin || hasPermission(user, "pychard:all-departments");
  const departments = allDepartments ? null : new Set([...ctx.headed, ...ctx.led, ...(user.departmentId ? [user.departmentId] : [])]);
  return {
    user,
    ctx,
    projectIds,
    departments,
    can: {
      view3d: hasPermission(user, "pychard:view-3d"),
      allDepartments,
      contributions: hasPermission(user, "pychard:contributions"),
      workload: hasPermission(user, "pychard:workload"),
      financials: hasPermission(user, "pychard:financials"),
      activity: hasPermission(user, "pychard:activity"),
      reports: hasPermission(user, "pychard:reports"),
      manageStages: hasPermission(user, "pychard:manage-stages"),
    },
  };
}

export function requireCan(scope: PychardScope, key: keyof PychardCan, message = "You don't have access to this part of Pychard") {
  if (!scope.can[key]) throw forbidden(message);
}

/** Task / milestone filter for "projects this person can see". */
export function inVisibleProjects(scope: PychardScope): Filter {
  return { project: scope.projectIds ? { $in: scope.projectIds } : { $ne: null } };
}

export function seesProject(scope: PychardScope, id: string): boolean {
  return !scope.projectIds || scope.projectIds.some((p) => String(p) === id);
}

/** 404 rather than 403, so the response doesn't confirm the project exists. */
export function assertProject(scope: PychardScope, id: string) {
  if (!/^[a-f\d]{24}$/i.test(id) || !seesProject(scope, id)) throw notFound("Project not found");
}

export function seesDepartment(scope: PychardScope, id: string | null | undefined): boolean {
  return !!id && (!scope.departments || scope.departments.has(id));
}

export const managesProject = (scope: PychardScope, id: string) => canManageProject(scope.ctx, id);

/** The project ids a filter narrows to, intersected with what the person can see. */
export async function filteredProjectIds(scope: PychardScope, f: PychardFilterInput): Promise<Types.ObjectId[]> {
  const and: Filter[] = [];
  if (scope.projectIds) and.push({ _id: { $in: scope.projectIds } });
  if (f.project) and.push({ _id: oid(f.project) });
  if (f.department) and.push({ departments: oid(f.department) });
  if (f.status === "OPEN") and.push({ status: { $nin: ["COMPLETED", "CANCELLED"] } });
  else if (f.status) and.push({ status: f.status });
  if (f.employee) {
    const [members, owned] = await Promise.all([
      ProjectMember.find({ user: oid(f.employee), isActive: true }).distinct("project"),
      Task.find({ $or: [{ owner: oid(f.employee) }, { collaborators: oid(f.employee) }], project: { $ne: null } }).distinct("project"),
    ]);
    and.push({ _id: { $in: [...members, ...owned] } });
  }
  and.push({ isArchived: { $ne: true } });
  return (await Project.find({ $and: and }).distinct("_id")) as Types.ObjectId[];
}

/** Date range of a filter: the last 30 days by default. */
export function rangeOf(f: { from?: string; to?: string }) {
  const to = f.to ? endOfDay(parseISO(f.to)) : endOfDay(new Date());
  const from = f.from ? startOfDay(parseISO(f.from)) : startOfDay(subDays(to, 29));
  return { from, to, label: { from: format(from, "yyyy-MM-dd"), to: format(to, "yyyy-MM-dd") } };
}
