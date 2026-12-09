/** Work goes straight to the people on a project; only Project Managers create tasks. In-memory database only. */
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
  process.env.MONGODB_URI = server.getUri("projecttasks");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, Notification, Task, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const projects = await import("@/services/project.service");
    const tasks = await import("@/services/task.service");
    const { createAllocationTasks } = await import("@/services/project-tasks.service");
    const { createProjectSchema, projectMembersSchema, updateProjectSchema } = await import("@/lib/validations/project");
    const { createTaskSchema } = await import("@/lib/validations/task");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const web = await Department.create({ name: "Web", code: "WEB" });
    const gfx = await Department.create({ name: "Design", code: "GFX" });
    const it = await Department.create({ name: "IT", code: "IT" });
    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const admin = await create("admin", "SUPER_ADMIN");
    const pm = await create("pm", "PROJECT_MANAGER");
    const webHead = await create("webhead", "DEPARTMENT_HEAD", web._id);
    const gfxHead = await create("gfxhead", "DEPARTMENT_HEAD", gfx._id);
    const webLead = await create("weblead", "TEAM_LEADER", web._id);
    const dev1 = await create("dev1", "EMPLOYEE", web._id);
    const dev2 = await create("dev2", "EMPLOYEE", web._id);
    const dev3 = await create("dev3", "EMPLOYEE", web._id);
    const designer = await create("designer", "EMPLOYEE", gfx._id);
    await Department.updateOne({ _id: web._id }, { head: webHead, teamLeaders: [webLead] });
    await Department.updateOne({ _id: gfx._id }, { head: gfxHead });

    let projectId = "";
    const owners = async () => (await Task.find({ project: projectId }).select("owner department title").lean()).map((t: any) => String(t.owner));

    await check("a new project gives every allocated person their own task, and a department with nobody its head", async () => {
      const p = await projects.createProject(await as(pm), createProjectSchema.parse({
        name: "Shop", departments: [String(web._id), String(gfx._id), String(it._id)], status: "ACTIVE", startDate: "2026-01-01", endDate: "2026-03-31",
        members: [{ user: dev1, department: String(web._id) }, { user: dev2, department: String(web._id) }],
        departmentMessages: [{ department: String(web._id), message: "Build the storefront" }],
      }));
      projectId = p.id;
      assert.deepEqual((await owners()).sort(), [dev1, dev2, gfxHead].sort(), "two Web people + the Design head; IT has no head and nobody allocated");
      const t: any = await Task.findOne({ project: projectId, owner: dev1 }).lean();
      assert.equal(t.title, "Shop: Web work");
      assert.match(t.description, /Instructions for Web: Build the storefront/);
      assert.equal(t.status, "TODO");
      assert.equal(t.workApproval.status, "NOT_REQUIRED", "ready to start, no approval round");
      assert.ok(await Notification.exists({ recipient: dev1, title: "New task assigned to you" }));
      assert.ok(await Notification.exists({ recipient: pm, title: /No one to give/ }), "the PM hears that IT has nobody");
    });

    await check("running it again creates nothing new", async () => {
      const r = await createAllocationTasks(await as(pm), projectId);
      assert.equal(r.created, 0);
      assert.equal((await owners()).length, 3);
    });

    await check("someone allocated later gets their task at once; a department added later goes to its head", async () => {
      await projects.updateProjectMembers(await as(pm), projectId, projectMembersSchema.parse({ add: [{ user: dev3, department: String(web._id) }] }));
      assert.ok((await owners()).includes(dev3));
      await projects.updateProjectMembers(await as(pm), projectId, projectMembersSchema.parse({ add: [{ user: designer, department: String(gfx._id) }] }));
      assert.ok((await owners()).includes(designer), "designer gets their own task even though the head already has one");
      assert.equal((await owners()).length, 5);
    });

    await check("only Project Managers (and Super Admin) create tasks; heads, leads and employees raise tickets", async () => {
      const input = createTaskSchema.parse({ project: projectId, department: String(web._id), title: "Extra work", owner: dev1 });
      await assert.rejects(tasks.createTask(await as(webHead), input), /Only a Project Manager can create tasks/);
      await assert.rejects(tasks.createTask(await as(webLead), input), /Only a Project Manager can create tasks/);
      await assert.rejects(tasks.createTask(await as(dev1), input), /Only a Project Manager can create tasks|Forbidden|permission/i);
      assert.ok((await tasks.createTask(await as(pm), input)).id);
      assert.ok((await tasks.createTask(await as(admin), { ...input, title: "Admin task" })).id);
      const head = await projects.getProject(await as(webHead), projectId);
      assert.equal(head.can.createTask, false, "no New task button for a head");
      assert.equal((await projects.getProject(await as(pm), projectId)).can.createTask, true);
    });

    await check("archived or closed projects get no automatic tasks", async () => {
      await projects.updateProject(await as(pm), projectId, updateProjectSchema.parse({ status: "ON_HOLD" }));
      await Task.updateMany({ project: projectId }, { status: "CANCELLED" });
      await projects.updateProject(await as(pm), projectId, updateProjectSchema.parse({ status: "CANCELLED" }));
      const r = await createAllocationTasks(await as(pm), projectId);
      assert.equal(r.created, 0);
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} project task checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
