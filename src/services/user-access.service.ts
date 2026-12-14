import "server-only";
import type { ClientSession, Types } from "mongoose";
import type { z } from "zod";
import type { CurrentUser } from "@/lib/auth/current-user";
import { escapeRegex, forbidden, notFound, paginate, unprocessable } from "@/lib/api";
import { recordAuditInTransaction } from "@/lib/audit";
import { accessSource, applyOverrides, GRANT_LIMITS, isActiveOverride, isOverridable, UNENFORCED_PERMISSIONS, type OverrideRule } from "@/lib/access-rules";
import { LOCKED_PERMISSIONS, PERMISSIONS, effectivePermissions, hasPermission, type Permission } from "@/lib/permissions";
import { loadPermissions } from "@/lib/permission-store";
import { getRoleById, getRoleByKey } from "@/lib/roles";
import { withTransaction } from "@/lib/transaction";
import { PYCHARD_ENABLED } from "@/lib/features";
import { normaliseModules, APP_MODULES } from "@/lib/modules";
import type { RoleKey, UserStatus } from "@/lib/constants";
import type { resetUserPermissionsSchema, setUserPermissionSchema, userAccessListSchema } from "@/lib/validations/access";
import { AuditLog, Department, ProjectMember, Role, User, UserPermissionOverride } from "@/models";
import type { UserAccessDetailDTO, UserAccessListDTO } from "@/types/dto";
import { DEPT_REF_FIELDS, iso, toDepartmentRef } from "./mappers";
import { oid, type Filter } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

type SetInput = z.output<typeof setUserPermissionSchema>;
type ResetInput = z.output<typeof resetUserPermissionsSchema>;
type ListQuery = z.output<typeof userAccessListSchema>;

const active = (now = new Date()) => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] });

export async function overridesFor(userId: string | Types.ObjectId): Promise<OverrideRule[]> {
  return UserPermissionOverride.find({ user: userId }).select("permission effect expiresAt").lean() as unknown as Promise<OverrideRule[]>;
}

/** What this person may do right now. Empty for unknown or deactivated accounts: the default is deny. */
export async function getEffectivePermissions(userId: string): Promise<Permission[]> {
  await loadPermissions();
  const user = await User.findById(userId).select("role status").lean();
  if (!user || user.status !== "ACTIVE") return [];
  const role = await getRoleById(user.role);
  if (!role) return [];
  return applyOverrides(role.key, effectivePermissions(role.key), await overridesFor(user._id));
}

export async function userHasPermission(userId: string, permission: Permission): Promise<boolean> {
  return hasPermission({ permissions: await getEffectivePermissions(userId) }, permission);
}

/** Individual access is managed by a Super Admin only. It is deliberately not a grantable permission. */
function requireSuperAdmin(actor: CurrentUser) {
  if (actor.role !== "SUPER_ADMIN") throw forbidden("Only a Super Admin can manage individual access");
}

async function editableTarget(actor: CurrentUser, userId: string) {
  requireSuperAdmin(actor);
  const target = await User.findById(userId).select("name role").lean();
  if (!target) throw notFound("Employee not found");
  if (String(target._id) === actor.id) throw forbidden("You can't change your own access");
  const role = await getRoleById(target.role);
  if (!role) throw unprocessable("This employee has no valid role");
  if (role.key === "SUPER_ADMIN") throw unprocessable("Super Admin access is fixed");
  return { target, role: role.key };
}

const describe = (inRole: boolean, effect: "allow" | "deny" | null) =>
  effect === "allow" ? "individually granted" : effect === "deny" ? "individually restricted" : inRole ? "inherited from role" : "not assigned";

async function audit(actor: CurrentUser, target: { _id: Types.ObjectId; name: string }, permission: string, from: string, to: string, reason: string, session?: ClientSession) {
  await recordAuditInTransaction(
    {
      actorId: actor.id,
      action: "access.user_permission",
      entityType: "Access",
      entityId: target._id,
      summary: `${target.name}: ${permission} changed from ${from} to ${to}. Reason: ${reason}`.slice(0, 500),
      changes: { [permission]: { from, to }, reason: { from: null, to: reason } },
    },
    session
  );
}

export async function setUserPermission(actor: CurrentUser, userId: string, input: SetInput): Promise<void> {
  const { target, role } = await editableTarget(actor, userId);
  if (!isOverridable(input.permission)) throw unprocessable("This permission can't be set for one person");
  const expiresAt = input.effect !== "inherit" && input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiresAt && expiresAt <= new Date()) throw unprocessable("The expiry must be in the future", { expiresAt: "Choose a future date" });

  await loadPermissions(true);
  const inRole = effectivePermissions(role).includes(input.permission);
  await withTransaction(async (session) => {
    const key = { user: target._id, permission: input.permission };
    const existing = await UserPermissionOverride.findOne(key).session(session ?? null).lean();
    const before = existing && isActiveOverride(existing as OverrideRule) ? existing.effect : null;
    if (input.effect === "inherit") {
      if (!existing) throw unprocessable("There is no individual setting to remove");
      await UserPermissionOverride.deleteOne(key, { session });
    } else {
      await UserPermissionOverride.updateOne(
        key,
        { $set: { effect: input.effect, reason: input.reason, grantedBy: oid(actor.id), expiresAt } },
        { upsert: true, runValidators: true, session }
      );
    }
    const after = input.effect === "inherit" ? null : input.effect;
    const until = expiresAt ? ` until ${expiresAt.toISOString()}` : "";
    await audit(actor, target, input.permission, describe(inRole, before), describe(inRole, after) + until, input.reason, session);
  });
}

/** Removes every individual setting, so the person follows their role again. */
export async function resetUserPermissions(actor: CurrentUser, userId: string, input: ResetInput): Promise<{ removed: number }> {
  const { target, role } = await editableTarget(actor, userId);
  await loadPermissions(true);
  return withTransaction(async (session) => {
    const rows = await UserPermissionOverride.find({ user: target._id }).session(session ?? null).lean();
    await UserPermissionOverride.deleteMany({ user: target._id }, { session });
    for (const r of rows) {
      const inRole = effectivePermissions(role).includes(r.permission as Permission);
      await audit(actor, target, r.permission, describe(inRole, r.effect), describe(inRole, null), input.reason, session);
    }
    return { removed: rows.length };
  });
}

/**
 * A grant was made for the person's old role, so it does not carry over to a new one.
 * Restrictions stay: keeping them can never widen access.
 */
export async function removeGrantsOnRoleChange(actor: CurrentUser, target: { _id: Types.ObjectId; name: string }): Promise<void> {
  const rows = await UserPermissionOverride.find({ user: target._id, effect: "allow" }).lean();
  if (!rows.length) return;
  await withTransaction(async (session) => {
    await UserPermissionOverride.deleteMany({ _id: { $in: rows.map((r) => r._id) } }, { session });
    for (const r of rows) await audit(actor, target, r.permission, "individually granted", "removed", "Role changed", session);
  });
}

export async function listUserAccess(actor: CurrentUser, query: ListQuery): Promise<UserAccessListDTO> {
  requireSuperAdmin(actor);
  const counts = await UserPermissionOverride.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: active() },
    { $group: { _id: "$user", n: { $sum: 1 } } },
  ]);
  const byUser = new Map(counts.map((c) => [String(c._id), c.n]));
  const customIds = counts.map((c) => c._id);

  const and: Filter[] = [];
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), "i");
    and.push({ $or: [{ name: rx }, { email: rx }, { employeeId: rx }] });
  }
  if (query.department) and.push({ department: oid(query.department) });
  if (query.role) and.push({ role: oid((await getRoleByKey(query.role)).id) });
  if (query.status) and.push({ status: query.status });
  if (query.custom) and.push({ _id: query.custom === "yes" ? { $in: customIds } : { $nin: customIds } });
  const filter = and.length ? { $and: and } : {};

  const [rows, total, employees, roles, recentChanges] = await Promise.all([
    User.find(filter)
      .select("name email employeeId role department status")
      .sort({ name: 1, _id: 1 })
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .populate("department", DEPT_REF_FIELDS)
      .lean(),
    User.countDocuments(filter),
    User.countDocuments(),
    Role.countDocuments(),
    AuditLog.countDocuments({ entityType: { $in: ["Access", "Role"] }, createdAt: { $gte: new Date(Date.now() - 7 * 86_400_000) } }),
  ]);

  const items = await Promise.all(
    rows.map(async (u: any) => {
      const role = await getRoleById(u.role);
      return {
        id: String(u._id),
        name: u.name,
        email: u.email,
        employeeId: u.employeeId,
        role: role ? { key: role.key, name: role.name } : null,
        department: toDepartmentRef(u.department),
        status: u.status as UserStatus,
        customCount: byUser.get(String(u._id)) ?? 0,
      };
    })
  );
  return { ...paginate(items, total, query.page, query.pageSize), summary: { employees, roles, customUsers: counts.length, recentChanges } };
}

export async function getUserAccess(actor: CurrentUser, userId: string): Promise<UserAccessDetailDTO> {
  requireSuperAdmin(actor);
  await loadPermissions(true);
  const user: any = await User.findById(userId).select("name email employeeId role department status").populate("department", DEPT_REF_FIELDS).lean();
  if (!user) throw notFound("Employee not found");
  const role = await getRoleById(user.role);
  if (!role) throw unprocessable("This employee has no valid role");

  const [rows, memberships, headed, led, dept] = await Promise.all([
    UserPermissionOverride.find({ user: user._id }).populate("grantedBy", "name").lean(),
    ProjectMember.find({ user: user._id, isActive: true }).populate("project", "name").lean(),
    Department.find({ head: user._id }).select("name").lean(),
    Department.find({ teamLeaders: user._id }).select("name").lean(),
    user.department ? Department.findById(user.department._id).select("modules").lean() : null,
  ]);

  const rolePerms = effectivePermissions(role.key as RoleKey);
  const current = new Map((rows as any[]).filter((r) => isActiveOverride(r)).map((r) => [r.permission as string, r]));
  const effective = new Set(applyOverrides(role.key, rolePerms, rows as unknown as OverrideRule[]));
  const permissions = (Object.keys(PERMISSIONS) as Permission[]).map((key) => {
    const o = role.key === "SUPER_ADMIN" || !isOverridable(key) ? undefined : current.get(key);
    return {
      key,
      label: PERMISSIONS[key],
      allowed: effective.has(key),
      inRole: rolePerms.includes(key),
      source: accessSource(rolePerms.includes(key), o?.effect ?? null),
      editable: role.key !== "SUPER_ADMIN" && String(user._id) !== actor.id && isOverridable(key),
      note: UNENFORCED_PERMISSIONS.includes(key) ? "Not enforced by the app yet." : LOCKED_PERMISSIONS.includes(key) ? "Reserved for Super Admin." : (GRANT_LIMITS[key] ?? null),
      override: o ? { reason: o.reason as string, grantedBy: (o.grantedBy?.name as string) ?? "", expiresAt: iso(o.expiresAt) } : null,
    };
  });

  const modules = role.key === "SUPER_ADMIN" ? null : normaliseModules(dept?.modules as string[] | undefined);
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    employeeId: user.employeeId,
    role: { key: role.key, name: role.name },
    department: toDepartmentRef(user.department),
    status: user.status as UserStatus,
    projects: (memberships as any[]).filter((m) => m.project).map((m) => m.project.name as string),
    heads: headed.map((d) => d.name),
    leads: led.map((d) => d.name),
    modules: modules ? APP_MODULES.filter((m) => modules.includes(m.key) && (PYCHARD_ENABLED || m.key !== "pychard")).map((m) => m.label) : null,
    permissions,
  };
}
