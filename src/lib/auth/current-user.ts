import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { connectDB } from "@/lib/db";
import { getRoleById } from "@/lib/roles";
import { hasPermission, effectivePermissions, type Permission } from "@/lib/permissions";
import { loadPermissions } from "@/lib/permission-store";
import { applyOverrides } from "@/lib/access-rules";
import { hasModule, homeHref, normaliseModules, type ModuleAccess, type ModuleKey } from "@/lib/modules";
import type { RoleKey } from "@/lib/constants";
import { Department, User, UserPermissionOverride } from "@/models";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  designation: string;
  avatarUrl: string;
  role: RoleKey;
  roleName: string;
  roleLevel: number;
  permissions: Permission[];
  departmentId: string | null;
  /** Dashboard modules this user may open; `null` = unrestricted. From the primary department. */
  modules: ModuleAccess;
};

/**
 * Resolves the signed-in user from the database on every request (memoised per
 * request with React `cache`). The JWT only carries the user id: status, role and
 * department always come from MongoDB, so deactivations and role changes take
 * effect immediately, and a password reset (sessionVersion bump) revokes sessions.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  await connectDB();
  await loadPermissions();
  const user = await User.findById(userId)
    .select("name email employeeId designation avatarUrl role department status sessionVersion")
    .lean();
  if (!user || user.status !== "ACTIVE") return null;
  if ((user.sessionVersion ?? 0) !== (session.user.sessionVersion ?? 0)) return null;

  const role = await getRoleById(user.role);
  if (!role) return null;

  // Super Admins always see everything, so a misconfigured department can never lock out administration.
  let modules: ModuleAccess = null;
  if (role.key !== "SUPER_ADMIN" && user.department) {
    const dept = await Department.findById(user.department).select("modules").lean();
    modules = normaliseModules(dept?.modules as string[] | undefined);
  }

  // Read on every request, so a grant, restriction or expiry applies at once.
  const overrides = role.key === "SUPER_ADMIN" ? [] : await UserPermissionOverride.find({ user: user._id }).select("permission effect expiresAt").lean();

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    employeeId: user.employeeId,
    designation: user.designation ?? "",
    avatarUrl: user.avatarUrl ?? "",
    role: role.key,
    roleName: role.name,
    roleLevel: role.level,
    permissions: applyOverrides(role.key, effectivePermissions(role.key), overrides),
    departmentId: user.department ? user.department.toString() : null,
    modules,
  };
});

/** For Server Components / pages: redirect to login if not signed in. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?reason=session");
  return user;
}

/** For pages: render the 403 screen if the permission is missing. */
export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = await requireUser();
  if (!hasPermission(user, permission)) redirect("/forbidden");
  return user;
}

/**
 * For pages: the user's department must give access to at least one of these modules.
 * Off → the first module they do have (so a disabled Dashboard still lands somewhere useful
 * after login), or the 403 screen when that is the page they asked for.
 */
export async function requireModule(...anyOf: ModuleKey[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (!hasModule(user.modules, ...anyOf)) {
    const home = homeHref(user.modules);
    redirect(anyOf.includes("dashboard") ? home : "/forbidden?reason=module");
  }
  return user;
}

/** For pages: module access first, then the role permission. */
export async function requireModulePermission(module: ModuleKey | ModuleKey[], permission: Permission): Promise<CurrentUser> {
  await requireModule(...(Array.isArray(module) ? module : [module]));
  return requirePermission(permission);
}
