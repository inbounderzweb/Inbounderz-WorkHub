/** Individual access on top of roles: real services against a disposable in-memory replica set. */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";
import { applyOverrides } from "@/lib/access-rules";
import { ROLE_PERMISSIONS } from "@/lib/permissions";

async function main() {
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  await check("no overrides leaves every role exactly as before (migration changes nothing)", () => {
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) assert.deepEqual(applyOverrides(role as RoleKey, perms, []), [...new Set(perms)]);
  });
  await check("locked permissions and Super Admin ignore overrides", () => {
    assert.ok(!applyOverrides("EMPLOYEE", [], [{ permission: "settings:manage", effect: "allow" }]).length);
    assert.deepEqual(applyOverrides("SUPER_ADMIN", ["employee:read"], [{ permission: "employee:read", effect: "deny" }]), ["employee:read"]);
  });

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("user_access");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { loadPermissions } = await import("@/lib/permission-store");
    const { AuditLog, Department, User, UserPermissionOverride } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const employees = await import("@/services/employee.service");
    const { setRolePermission } = await import("@/services/settings.service");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) => {
      const r = await getRoleByKey(role);
      return String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: r.id, department }))._id);
    };
    /** The signed-in user as a request would see them right now. */
    const as = async (id: string): Promise<CurrentUser> => {
      const u = await User.findById(id).populate<{ role: { key: RoleKey; name: string; level: number } }>("role").lean();
      return { id, name: u!.name, email: u!.email, employeeId: u!.employeeId, designation: "", avatarUrl: "", role: u!.role.key, roleName: u!.role.name, roleLevel: u!.role.level, departmentId: u!.department ? String(u!.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };

    const admin = await create("ADMIN", "SUPER_ADMIN");
    const heads: Record<string, { id: string; dept: string; member: string }> = {};
    for (const [name, code] of [["arun", "MKT"], ["rahul", "DEV"], ["akash", "OPS"]]) {
      const dept = await Department.create({ name: code, code });
      const id = await create(name, "DEPARTMENT_HEAD", dept._id);
      await Department.updateOne({ _id: dept._id }, { head: id });
      heads[name] = { id, dept: String(dept._id), member: await create(`${name}-member`, "EMPLOYEE", dept._id) };
    }
    const { arun, rahul, akash } = heads;
    const edit = async (actor: string, target: string) => employees.updateEmployee(await as(actor), target, { phone: "+91 90000 00000" });
    const set = async (target: string, permission: "employee:update" | "employee:read" | "employee:reset-password", effect: "allow" | "deny" | "inherit", expiresAt: string | null = null) =>
      access.setUserPermission(await as(admin), target, { permission, effect, reason: "test reason", expiresAt });

    await check("role view permission applies to all three heads, within their scope", async () => {
      for (const h of [arun, rahul, akash]) {
        await employees.getEmployee(await as(h.id), h.member);
      }
      await assert.rejects(employees.getEmployee(await as(arun.id), rahul.member), /not found/i);
    });

    await setRolePermission(await as(admin), "DEPARTMENT_HEAD", "employee:update", false);

    await check("granting edit to one head does not affect the other two", async () => {
      await set(arun.id, "employee:update", "allow");
      await edit(arun.id, arun.member);
      await assert.rejects(edit(rahul.id, rahul.member), /permission/i);
      await assert.rejects(edit(akash.id, akash.member), /permission/i);
    });
    await check("an individual grant stays inside the head's own department", async () => {
      await assert.rejects(edit(arun.id, rahul.member), /permission/i);
    });
    await check("individual deny beats a later role grant; others inherit the role change", async () => {
      await set(rahul.id, "employee:update", "deny");
      await setRolePermission(await as(admin), "DEPARTMENT_HEAD", "employee:update", true);
      await assert.rejects(edit(rahul.id, rahul.member), /permission/i);
      await edit(akash.id, akash.member);
    });
    await check("removing the override returns the person to the role", async () => {
      await set(rahul.id, "employee:update", "inherit");
      await edit(rahul.id, rahul.member);
    });
    await check("a deactivated account has no permissions", async () => {
      await User.updateOne({ _id: akash.id }, { status: "INACTIVE" });
      assert.deepEqual(await access.getEffectivePermissions(akash.id), []);
      await User.updateOne({ _id: akash.id }, { status: "ACTIVE" });
    });
    await check("nobody can grant themselves access; only a Super Admin manages it", async () => {
      await assert.rejects(access.setUserPermission(await as(arun.id), arun.id, { permission: "employee:reset-password", effect: "allow", reason: "self" }), /Super Admin/);
      await assert.rejects(access.setUserPermission(await as(arun.id), rahul.id, { permission: "employee:update", effect: "deny", reason: "other" }), /Super Admin/);
      await assert.rejects(access.listUserAccess(await as(arun.id), { page: 1, pageSize: 10, q: "", department: "", role: "", status: "", custom: "" }), /Super Admin/);
      await assert.rejects(set(admin, "employee:update", "deny"), /own access/);
      await assert.rejects(set(await create("ADMIN2", "SUPER_ADMIN"), "employee:update", "deny"), /fixed/);
    });
    await check("an expired temporary grant is ignored", async () => {
      const emp = arun.member;
      await set(emp, "employee:read", "allow", new Date(Date.now() + 60_000).toISOString());
      assert.ok(await access.userHasPermission(emp, "employee:read"));
      await UserPermissionOverride.updateOne({ user: emp }, { expiresAt: new Date(Date.now() - 1000) });
      assert.ok(!(await access.userHasPermission(emp, "employee:read")));
      await assert.rejects(set(emp, "employee:read", "allow", new Date(Date.now() - 1000).toISOString()), /future/);
    });
    await check("a granted password reset cannot take over a Super Admin", async () => {
      await set(arun.id, "employee:reset-password", "allow");
      await assert.rejects(employees.adminResetPassword(await as(arun.id), admin, "Passw0rd!x"), /can't reset/);
    });
    await check("changing role removes individual grants but keeps restrictions", async () => {
      await set(arun.id, "employee:read", "deny");
      await employees.updateEmployee(await as(admin), arun.id, { role: "TEAM_LEADER" });
      const left = await UserPermissionOverride.find({ user: arun.id }).lean();
      assert.deepEqual(left.map((o) => [o.permission, o.effect]), [["employee:read", "deny"]]);
    });
    await check("list, detail and reset report the individual settings", async () => {
      const list = await access.listUserAccess(await as(admin), { page: 1, pageSize: 50, q: "", department: "", role: "", status: "", custom: "yes" });
      assert.deepEqual(list.items.map((u) => u.id), [arun.id]);
      const detail = await access.getUserAccess(await as(admin), arun.id);
      assert.equal(detail.permissions.find((p) => p.key === "employee:read")!.source, "RESTRICTED");
      assert.equal((await access.resetUserPermissions(await as(admin), arun.id, { reason: "tidy up" })).removed, 1);
      await loadPermissions(true);
      assert.ok(await access.userHasPermission(arun.id, "employee:read"));
    });
    await check("every change is audited and audit entries cannot be altered", async () => {
      const rows = await AuditLog.find({ entityType: "Access" }).lean();
      assert.ok(rows.length >= 8);
      assert.ok(rows.every((r) => r.actor && r.entityId && (r.changes as Record<string, unknown>).reason));
      await assert.rejects(AuditLog.updateOne({ _id: rows[0]._id }, { summary: "x" }), /append-only/);
      await assert.rejects(AuditLog.deleteMany({}), /append-only/);
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} checks passed`);
}

main().catch((err) => { console.error(err); process.exit(1); });
