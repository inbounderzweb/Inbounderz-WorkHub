/** Department module access: catalogue rules, create/update through the service, and search scoping. Disposable in-memory Mongo. */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import type { RoleKey } from "@/lib/constants";
import { hasModule, homeHref, modulesForHref, MODULE_KEYS, normaliseModules } from "@/lib/modules";
import { createDepartmentSchema, updateDepartmentSchema } from "@/lib/validations/department";

async function main() {
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  // Pure rules
  await check("unrestricted access allows every module", () => {
    assert.equal(hasModule(null, "workload"), true);
    assert.equal(homeHref(null), "/dashboard");
  });
  await check("restricted access only allows listed modules", () => {
    assert.equal(hasModule(["tickets"], "tickets"), true);
    assert.equal(hasModule(["tickets"], "clients"), false);
    assert.equal(hasModule(["my-tasks"], "all-tasks", "my-tasks"), true);
  });
  await check("detail pages open from either related module", () => {
    assert.deepEqual(modulesForHref("/tasks/abc"), ["all-tasks", "my-tasks"]);
    assert.deepEqual(modulesForHref("/tasks"), ["all-tasks"]);
    assert.deepEqual(modulesForHref("/tickets/reviews"), ["tickets"]);
    assert.deepEqual(modulesForHref("/tickets/123"), ["tickets", "my-tasks"]);
    assert.equal(modulesForHref("/profile"), null);
  });
  await check("home falls back to first allowed module, then profile", () => {
    assert.equal(homeHref(["tickets", "my-tasks"]), "/my-tasks");
    assert.equal(homeHref([]), "/profile");
  });
  await check("validation keeps catalogue order, defaults to all, rejects unknown", () => {
    const parsed = createDepartmentSchema.parse({ name: "Design", code: "DES", modules: ["tickets", "dashboard"] });
    assert.deepEqual(parsed.modules, ["dashboard", "tickets"]);
    assert.deepEqual(createDepartmentSchema.parse({ name: "Design", code: "DES" }).modules, [...MODULE_KEYS]);
    assert.equal(updateDepartmentSchema.parse({ name: "X Y" }).modules, undefined);
    assert.throws(() => createDepartmentSchema.parse({ name: "Design", code: "DES", modules: ["hacking"] }));
    assert.equal(normaliseModules(undefined), null);
    assert.deepEqual(normaliseModules(["settings", "bogus", "dashboard"]), ["dashboard"]);
  });

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("dept_modules");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, User } = await import("@/models");
    const { createDepartment, updateDepartment } = await import("@/services/department.service");
    const { globalSearch } = await import("@/services/search.service");
    const { workloadEmployees, employeeWorkloadDetail } = await import("@/services/workload.service");
    const { workloadEmployeesQuerySchema } = await import("@/lib/validations/workload");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const actor = async (key: string, role: RoleKey, departmentId: string | null = null, modules: CurrentUser["modules"] = null): Promise<CurrentUser> => {
      const r = await getRoleByKey(role);
      const u = await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: r.id, department: departmentId });
      return { id: String(u._id), name: key, email: u.email, employeeId: key, role, roleName: r.name, roleLevel: r.level, departmentId, designation: "", avatarUrl: "", permissions: ROLE_PERMISSIONS[role], modules };
    };
    const admin = await actor("ADMIN1", "SUPER_ADMIN");

    const legacy = await Department.create({ name: "Legacy Dept", code: "LEG" });
    await check("department without stored modules reports every module", async () => {
      const raw = await Department.findById(legacy._id).lean();
      assert.equal(raw?.modules, undefined);
      const dto = await updateDepartment(admin, String(legacy._id), {});
      assert.deepEqual(dto.modules, [...MODULE_KEYS]);
    });

    let deptId = "";
    await check("Super Admin creates a department with chosen modules", async () => {
      const dto = await createDepartment(admin, createDepartmentSchema.parse({ name: "Content Team", code: "CNT", modules: ["my-tasks", "tickets"] }));
      deptId = dto.id;
      assert.deepEqual(dto.modules, ["my-tasks", "tickets"]);
    });
    await check("Super Admin edits modules (including clearing all)", async () => {
      const dto = await updateDepartment(admin, deptId, updateDepartmentSchema.parse({ modules: ["dashboard", "employees"] }));
      assert.deepEqual(dto.modules, ["dashboard", "employees"]);
      const cleared = await updateDepartment(admin, deptId, updateDepartmentSchema.parse({ modules: [] }));
      assert.deepEqual(cleared.modules, []);
      await updateDepartment(admin, deptId, updateDepartmentSchema.parse({ modules: ["my-tasks"] }));
    });

    await check("a Department Head cannot change module access", async () => {
      const head = await actor("HEAD1", "DEPARTMENT_HEAD", deptId, ["my-tasks"]);
      await Department.updateOne({ _id: deptId }, { $set: { head: head.id } });
      await assert.rejects(updateDepartment(head, deptId, updateDepartmentSchema.parse({ modules: [...MODULE_KEYS] })), /Super Admin/);
      // Re-sending the current set (what the edit form does) is not a change.
      await updateDepartment(head, deptId, updateDepartmentSchema.parse({ modules: ["my-tasks"] }));
    });

    await check("global search hides results from disabled modules", async () => {
      const manager = await actor("PM1", "PROJECT_MANAGER", deptId, ["my-tasks"]);
      const res = await globalSearch(manager, "Content");
      assert.equal(res.departments.length, 0);
      assert.equal(res.employees.length, 0);
      const open = await globalSearch({ ...manager, modules: null }, "Content");
      assert.ok(open.departments.length >= 1 || !ROLE_PERMISSIONS.PROJECT_MANAGER.includes("department:read"));
    });

    await check("every role has View team workload by default", () => {
      for (const role of ["PROJECT_MANAGER", "SALES_EXECUTIVE", "DEPARTMENT_HEAD", "TEAM_LEADER", "EMPLOYEE"] as const) {
        assert.ok(ROLE_PERMISSIONS[role].includes("workload:view"), role);
      }
    });
    await check("an employee sees only their own department's workload", async () => {
      const otherDept = await Department.create({ name: "Other Team", code: "OTH" });
      const me = await actor("EMP1", "EMPLOYEE", String(legacy._id));
      const mate = await actor("EMP2", "EMPLOYEE", String(legacy._id));
      const stranger = await actor("EMP3", "EMPLOYEE", String(otherDept._id));
      const list = await workloadEmployees(me, workloadEmployeesQuerySchema.parse({}));
      const ids = list.items.map((r) => r.id);
      assert.ok(ids.includes(me.id) && ids.includes(mate.id));
      assert.ok(!ids.includes(stranger.id));
      await employeeWorkloadDetail(me, mate.id, "week");
      await assert.rejects(employeeWorkloadDetail(me, stranger.id, "week"), /not found/i);
      await assert.rejects(workloadEmployees(me, workloadEmployeesQuerySchema.parse({ project: String(otherDept._id) })), /Project Managers/);
    });
    await check("revoking View team workload blocks a role", async () => {
      const me = await actor("EMP4", "EMPLOYEE", String(legacy._id));
      const { setRuntimePermissions } = await import("@/lib/permissions");
      setRuntimePermissions({ EMPLOYEE: ROLE_PERMISSIONS.EMPLOYEE.filter((p) => p !== "workload:view") });
      try {
        await assert.rejects(workloadEmployees(me, workloadEmployeesQuerySchema.parse({})), /permission/i);
      } finally {
        setRuntimePermissions({ EMPLOYEE: ROLE_PERMISSIONS.EMPLOYEE });
      }
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} checks passed`);
}

main().catch((err) => { console.error(err); process.exit(1); });
