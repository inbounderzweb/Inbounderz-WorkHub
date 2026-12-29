/** Quick work end to end, against the real services. In-memory database only. */
/* eslint-disable @typescript-eslint/no-explicit-any -- test inputs are built loosely on purpose */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";

async function main() {
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("quickwork");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, Project, ProjectMember, Task, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const projects = await import("@/services/project.service");
    const tasks = await import("@/services/task.service");
    const { createQuickWork } = await import("@/services/quick-work.service");
    const { createProjectSchema } = await import("@/lib/validations/project");
    const { quickWorkSchema } = await import("@/lib/validations/quick-work");
    const { taskListQuerySchema } = await import("@/lib/validations/task");
    const { serviceLabel } = await import("@/lib/constants");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const gfx = await Department.create({ name: "Design", code: "GFX" });
    const web = await Department.create({ name: "Web", code: "WEB" });
    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const pm = await create("pm", "PROJECT_MANAGER");
    const head = await create("gfxhead", "DEPARTMENT_HEAD", gfx._id);
    const designer = await create("designer", "EMPLOYEE", gfx._id);
    const dev = await create("dev", "EMPLOYEE", web._id);
    await Department.updateOne({ _id: gfx._id }, { head });
    const Q = (extra: Record<string, unknown>) => quickWorkSchema.parse({ title: "Two Instagram posts", serviceType: "SMM", department: String(gfx._id), ...extra });

    const existing = await projects.createProject(await as(pm), createProjectSchema.parse({ name: "ABC Company", departments: [String(web._id)], status: "ACTIVE" }));

    await check("existing project: one task with the service, department and employee; the department joins the project", async () => {
      const r = await createQuickWork(await as(pm), Q({ projectMode: "EXISTING", project: existing.id, owner: designer, dueDate: "2027-01-10" }));
      assert.equal(r.projectCreated, false);
      const t: any = await Task.findById(r.taskId).lean();
      assert.equal(t.quickWork, true);
      assert.equal(t.serviceType, "SMM");
      assert.equal(String(t.department), String(gfx._id));
      assert.equal(String(t.owner), designer);
      assert.equal(String(t.project), existing.id);
      const p: any = await Project.findById(existing.id).lean();
      assert.ok(p.departments.some((d: any) => String(d) === String(gfx._id)), "Design added to the project");
      const item = (await tasks.listTasks(await as(pm), taskListQuerySchema.parse({ scope: "all", kind: "quick" }))).items;
      assert.deepEqual(item.map((i: any) => i.id), [r.taskId], "Quick work filter");
      assert.equal(item[0].quickWork?.service, serviceLabel("SMM"), "shows the service's name");
      const oneTime = (await tasks.listTasks(await as(pm), taskListQuerySchema.parse({ scope: "all", kind: "one-time" }))).items;
      assert.ok(!oneTime.some((i: any) => i.id === r.taskId), "not listed as one-time");
    });

    await check("new project: made with only that department and employee, and no extra generic tasks", async () => {
      const before = await Project.countDocuments();
      const r = await createQuickWork(await as(pm), Q({ projectMode: "NEW", projectName: "Diwali banner", owner: designer }));
      assert.equal(r.projectCreated, true);
      assert.equal(await Project.countDocuments(), before + 1);
      const p: any = await Project.findById(r.projectId).lean();
      assert.equal(p.name, "Diwali banner");
      assert.equal(p.status, "ACTIVE");
      assert.deepEqual(p.departments.map(String), [String(gfx._id)]);
      assert.equal(await Task.countDocuments({ project: r.projectId }), 1, "just the quick work task");
      assert.ok(await ProjectMember.exists({ project: r.projectId, user: designer, isActive: true }), "employee allocated");
    });

    await check("checks: service offered, employee in the department, project name, permissions; nothing left behind", async () => {
      const before = await Project.countDocuments();
      await assert.rejects(createQuickWork(await as(pm), Q({ projectMode: "NEW", projectName: "Bad", serviceType: "NOPE" })), /service/);
      await assert.rejects(createQuickWork(await as(pm), Q({ projectMode: "NEW", projectName: "Wrong person", owner: dev })), /Design/);
      assert.throws(() => Q({ projectMode: "NEW", projectName: "" }), /name/);
      assert.throws(() => Q({ projectMode: "EXISTING" }), /Pick a project/);
      await assert.rejects(createQuickWork(await as(designer), Q({ projectMode: "NEW", projectName: "Mine" })), /Project Manager|create/);
      assert.equal(await Project.countDocuments(), before, "no half-made project");
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} quick-work checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
