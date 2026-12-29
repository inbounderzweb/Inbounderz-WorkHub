/** Monthly recurring services end to end, against the real services. In-memory database only. */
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
  process.env.MONGODB_URI = server.getUri("recurring");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, Notification, Project, RecurringService, Task, TaskActivity, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const projects = await import("@/services/project.service");
    const tasks = await import("@/services/task.service");
    const rs = await import("@/services/recurring-service.service");
    const { addMonths, periodOf } = await import("@/lib/recurring");
    const { createProjectSchema, updateProjectSchema } = await import("@/lib/validations/project");
    const { createRecurringServiceSchema, recurringActionSchema, updateRecurringServiceSchema } = await import("@/lib/validations/recurring");
    const { taskListQuerySchema } = await import("@/lib/validations/task");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const gfx = await Department.create({ name: "Design", code: "GFX" });
    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const pm = await create("pm", "PROJECT_MANAGER");
    const sales = await create("sales", "SALES_EXECUTIVE");
    const head = await create("gfxhead", "DEPARTMENT_HEAD", gfx._id);
    const designer = await create("designer", "EMPLOYEE", gfx._id);
    const designer2 = await create("designer2", "EMPLOYEE", gfx._id);
    const outsider = await create("outsider", "EMPLOYEE", null);
    await Department.updateOne({ _id: gfx._id }, { head });

    const now = periodOf(new Date());
    const p = await projects.createProject(await as(pm), createProjectSchema.parse({
      name: "ABC Company", departments: [String(gfx._id)], status: "ACTIVE", startDate: `${now}-01`,
      members: [{ user: designer, department: String(gfx._id) }],
    }));
    const projectId = p.id;
    const oneTimeBefore = await Task.countDocuments({ project: projectId });
    const add = async (input: Record<string, unknown>) =>
      rs.createRecurringService(await as(pm), projectId, createRecurringServiceSchema.parse({ department: String(gfx._id), startPeriod: now, deliveryDay: 25, owner: designer, ...input }));
    const months = async (id: string) => Task.find({ recurringService: id }).sort({ period: 1 }).lean();
    // A moment in the month `k` months from now (business time), to move the clock forward.
    const inMonth = (k: number) => new Date(`${addMonths(now, k)}-10T06:00:00Z`);

    let three: any, twelve: any, forever: any;

    await check("one-time work is unchanged: project tasks are plain tasks with no recurring fields", async () => {
      assert.ok(oneTimeBefore >= 1);
      const t: any = await Task.findOne({ project: projectId }).lean();
      assert.equal(t.recurringService, undefined);
      assert.equal(t.period, undefined);
      const list = await tasks.listTasks(await as(pm), taskListQuerySchema.parse({ scope: "all", project: projectId, kind: "one-time" }));
      assert.equal(list.total, oneTimeBefore);
      assert.equal(list.items[0].recurring, null);
    });

    await check("3-month service: only this month's task now; each later month opens when it starts; never a 4th", async () => {
      three = await add({ title: "Poster Design", durationMonths: 3 });
      assert.deepEqual((await months(three.id)).map((r: any) => r.period), [now], "next month isn't shown yet");
      assert.equal(three.months.length, 1);
      assert.equal(three.progress.totalMonths, 3);
      assert.ok(await Notification.exists({ recipient: designer, title: "New monthly task assigned to you" }));
      assert.deepEqual((await rs.generateMonths(three.id, inMonth(1))).map((c) => c.period), [addMonths(now, 1)], "opens on its month");
      assert.deepEqual((await rs.generateMonths(three.id, inMonth(2))).map((c) => c.period), [addMonths(now, 2)]);
      assert.deepEqual(await rs.generateMonths(three.id, inMonth(5)), [], "no month after the last");
      const rows: any[] = await months(three.id);
      assert.ok(rows.every((r) => String(r.owner) === designer && r.status === "TODO" && String(r.department) === String(gfx._id)));
      assert.match(rows[1].title, /^Poster Design – /);
      assert.equal(rows[0].dueDate.toISOString().slice(0, 10), `${now}-25`);
      assert.ok(await TaskActivity.exists({ task: rows[0]._id, action: "CREATED", message: /Generated month 1/ }));
    });

    await check("12-month service: months missed while nobody used the app are caught up, with the right month/year", async () => {
      twelve = await add({ title: "SEO Report", durationMonths: 12 });
      assert.equal((await months(twelve.id)).length, 1);
      await rs.generateMonths(twelve.id, inMonth(11));
      const rows: any[] = await months(twelve.id);
      assert.equal(rows.length, 12);
      assert.equal(rows[11].period, addMonths(now, 11));
      assert.equal(new Set(rows.map((r) => r.period)).size, 12);
      // Back to the real date: the untouched future months are taken back again.
      assert.equal(await rs.withdrawFutureMonths(await RecurringService.findById(twelve.id).lean(), now), 11);
      assert.deepEqual((await months(twelve.id)).map((r: any) => r.period), [now]);
    });

    await check("unlimited service: only this month; next month appears on its 1st, never an endless list", async () => {
      forever = await add({ title: "Social Media Posts", durationMonths: "" });
      assert.equal(forever.durationType, "UNLIMITED");
      assert.equal(forever.progress.percent, null, "no percentage for an endless service");
      assert.deepEqual((await months(forever.id)).map((r: any) => r.period), [now]);
      assert.deepEqual(await rs.generateMonths(forever.id), [], "nothing more this month");
      assert.deepEqual((await rs.generateMonths(forever.id, inMonth(1))).map((c) => c.period), [addMonths(now, 1)]);
      await rs.withdrawFutureMonths(await RecurringService.findById(forever.id).lean(), now);
      assert.deepEqual((await months(forever.id)).map((r: any) => r.period), [now]);
    });

    await check("duplicate monthly tasks can't be created, even by racing or direct inserts", async () => {
      const before = await Task.countDocuments({ recurringService: forever.id });
      const again = await Promise.all([rs.generateMonths(forever.id), rs.generateMonths(three.id), rs.generateMonths(twelve.id)]);
      assert.deepEqual(again.map((a) => a.length), [0, 0, 0]);
      assert.equal(await Task.countDocuments({ recurringService: forever.id }), before);
      await assert.rejects(
        Task.create({ taskNumber: "TSK-DUP", title: "dup", project: projectId, recurringService: forever.id, period: now, createdBy: pm }),
        (err: any) => err.code === 11000
      );
      // Re-running from scratch (pointer reset) still can't duplicate: the unique index rejects each month.
      await RecurringService.updateOne({ _id: three.id }, { $set: { generatedThrough: null } });
      assert.equal((await rs.generateMonths(three.id)).length, 0);
      assert.equal(await Task.countDocuments({ recurringService: three.id }), 3);
    });

    await check("completing month 1 leaves month 2 untouched", async () => {
      const [m1, m2]: any[] = await months(three.id);
      await tasks.changeTaskStatus(await as(designer), String(m1._id), "IN_PROGRESS", "");
      await tasks.changeTaskStatus(await as(designer), String(m1._id), "IN_REVIEW", "January posters attached");
      await tasks.reviewTask(await as(head), String(m1._id), "APPROVE", "Looks good");
      assert.equal((await Task.findById(m1._id).lean())!.status, "COMPLETED");
      assert.equal((await Task.findById(m2._id).lean())!.status, "TODO");
      const svc = await rs.getRecurringService(await as(pm), three.id);
      assert.equal(svc.progress.completed, 1);
      assert.equal(svc.progress.percent, 33);
      assert.equal(svc.months[0].state, "COMPLETED");
      assert.ok(svc.months[0].approvedAt);
    });

    await check("rejecting a monthly submission is tracked as a revision on that month only", async () => {
      const [, m2]: any[] = await months(three.id);
      await tasks.changeTaskStatus(await as(designer), String(m2._id), "IN_PROGRESS", "");
      await tasks.changeTaskStatus(await as(designer), String(m2._id), "IN_REVIEW", "");
      await tasks.reviewTask(await as(head), String(m2._id), "REQUEST_CHANGES", "Use the new brand colours");
      assert.equal((await Task.findById(m2._id).lean())!.status, "CHANGES_REQUESTED");
      assert.ok(await TaskActivity.exists({ task: m2._id, action: "CHANGES_REQUESTED" }));
      assert.ok(await Notification.exists({ recipient: designer, title: /changes/i }));
    });

    await check("reassigning moves only months not yet started; history stays", async () => {
      await rs.updateRecurringService(await as(pm), three.id, updateRecurringServiceSchema.parse({ owner: designer2 }));
      const [m1, m2, m3]: any[] = await months(three.id);
      assert.equal(String(m1.owner), designer, "completed month keeps its owner");
      assert.equal(String(m2.owner), designer, "month being revised keeps its owner");
      assert.equal(String(m3.owner), designer2, "upcoming month moves to the new owner");
      assert.ok(await TaskActivity.exists({ task: m3._id, action: "ASSIGNED", message: /Reassigned to designer2/ }));
      assert.ok(await TaskActivity.exists({ task: m1._id, action: "ASSIGNED", message: /designer/ }), "original assignment still on record");
    });

    await check("only the project manager can change services; others in the team can view them", async () => {
      await assert.rejects(rs.createRecurringService(await as(designer), projectId, createRecurringServiceSchema.parse({ title: "Extra", department: String(gfx._id), startPeriod: now, deliveryDay: 1 })), /manager/i);
      await assert.rejects(rs.recurringServiceAction(await as(head), three.id, recurringActionSchema.parse({ action: "pause" })), /manager/i);
      const seen = await rs.listRecurringServices(await as(designer), projectId);
      assert.equal(seen.length, 3);
      assert.equal(seen[0].can.manage, false);
      await assert.rejects(rs.listRecurringServices(await as(outsider), projectId), /not found/i);
      await assert.rejects(rs.listRecurringServices(await as(sales), projectId), /not found/i, "Sales sees only the projects they handed over");
      await assert.rejects(add({ title: "Bad owner", owner: outsider }), /department/i);
    });

    await check("pausing holds upcoming months; resuming releases exactly those", async () => {
      await rs.generateMonths(twelve.id, inMonth(11)); // months made ahead (as older versions did)
      await rs.recurringServiceAction(await as(pm), twelve.id, recurringActionSchema.parse({ action: "pause" }));
      const held: any[] = await Task.find({ recurringService: twelve.id, status: "ON_HOLD" }).lean();
      assert.equal(held.length, 11, "every month after the current one");
      assert.equal((await Task.findOne({ recurringService: twelve.id, period: now }).lean())!.status, "TODO", "current month keeps going");
      await rs.recurringServiceAction(await as(pm), twelve.id, recurringActionSchema.parse({ action: "resume" }));
      assert.equal(await Task.countDocuments({ recurringService: twelve.id, status: "ON_HOLD" }), 0);
      assert.equal(await Task.countDocuments({ recurringService: twelve.id, tags: "recurring-paused" }), 0);
    });

    await check("cancelling one service stops it without touching other services or one-time tasks", async () => {
      const otherBefore = (await months(three.id)).map((t: any) => t.status);
      await assert.rejects(rs.recurringServiceAction(await as(pm), twelve.id, recurringActionSchema.parse({ action: "cancel" })), /reason/i);
      const done = await rs.recurringServiceAction(await as(pm), twelve.id, recurringActionSchema.parse({ action: "cancel", reason: "Client dropped SEO" }));
      assert.equal(done.status, "CANCELLED");
      assert.equal(await Task.countDocuments({ recurringService: twelve.id, status: "CANCELLED" }), 11);
      assert.equal((await Task.findOne({ recurringService: twelve.id, period: now }).lean())!.status, "TODO", "started/current month is kept");
      assert.deepEqual((await months(three.id)).map((t: any) => t.status), otherBefore);
      assert.equal(await Task.countDocuments({ project: projectId, recurringService: { $exists: false }, status: "CANCELLED" }), 0);
      assert.equal((await rs.generateMonths(twelve.id, new Date(`${addMonths(now, 14)}-01T00:00:00Z`))).length, 0);
    });

    await check("task list filters: monthly vs one-time, month, overdue and upcoming", async () => {
      const pmUser = await as(pm);
      const q = (extra: Record<string, string>) => tasks.listTasks(pmUser, taskListQuerySchema.parse({ scope: "all", project: projectId, pageSize: "100", ...extra }));
      const recurring = await q({ kind: "recurring" });
      assert.ok(recurring.items.every((i) => i.recurring));
      assert.equal(recurring.total, await Task.countDocuments({ project: projectId, recurringService: { $type: "objectId" } }));
      const thisMonth = await q({ kind: "recurring", period: now });
      assert.ok(thisMonth.items.length >= 3 && thisMonth.items.every((i) => i.recurring!.period === now));
      const upcoming = await q({ due: "upcoming" });
      assert.ok(upcoming.items.length > 0 && upcoming.items.every((i) => i.recurring && i.recurring.period > now));
      const m3: any = (await months(three.id))[2];
      await Task.updateOne({ _id: m3._id }, { $set: { dueDate: new Date(Date.now() - 86_400_000) } });
      const overdue = await q({ due: "overdue", kind: "recurring" });
      assert.ok(overdue.items.some((i) => i.id === String(m3._id)));
      assert.equal((await rs.getRecurringService(pmUser, three.id)).progress.overdue, 1);
    });

    await check("closing the project ends its services and no future months are generated", async () => {
      await assert.rejects(projects.updateProject(await as(pm), projectId, updateProjectSchema.parse({ status: "COMPLETED" })), /monthly recurring service/);
      await projects.updateProject(await as(pm), projectId, updateProjectSchema.parse({ status: "CANCELLED" }));
      const after: any[] = await RecurringService.find({ project: projectId }).lean();
      assert.ok(after.every((x) => ["ENDED", "CANCELLED"].includes(x.status)));
      assert.ok(after.filter((x) => x.status === "ENDED").every((x) => x.endedBy && x.endedAt && /Project cancelled/.test(x.endReason)));
      const before = await Task.countDocuments({ recurringService: forever.id });
      assert.equal((await rs.generateMonths(forever.id, new Date(`${addMonths(now, 6)}-01T00:00:00Z`))).length, 0);
      await rs.sweepRecurringServices(true);
      assert.equal(await Task.countDocuments({ recurringService: forever.id }), before);
      assert.ok(await Task.exists({ recurringService: three.id, status: "COMPLETED" }), "delivered months are kept");
    });

    await check("creating a monthly project: each deliverable gets its months; other departments get the usual task", async () => {
      const web = await Department.create({ name: "Web", code: "WEB" });
      const webDev = await create("webdev", "EMPLOYEE", web._id);
      const before = await Project.countDocuments();
      const created = await projects.createProject(await as(pm), createProjectSchema.parse({
        name: "Canup project", departments: [String(gfx._id), String(web._id)], status: "ON_HOLD", startDate: `${now}-10`,
        members: [{ user: designer, department: String(gfx._id) }, { user: webDev, department: String(web._id) }],
        deliveryType: "MONTHLY",
        monthlyDeliverables: [
          { title: "Poster design", department: String(gfx._id), durationMonths: 4, deliveryDay: 20, owner: designer, instructions: "12 posters" },
          { title: "Video", department: String(gfx._id), durationMonths: "", owner: designer },
        ],
      }));
      assert.equal(await Project.countDocuments(), before + 1);
      const services: any[] = await RecurringService.find({ project: created.id }).sort({ title: 1 }).lean();
      assert.deepEqual(services.map((x) => [x.title, x.durationType, x.durationMonths]), [["Poster design", "FIXED", 4], ["Video", "UNLIMITED", null]]);
      let posters: any[] = await Task.find({ recurringService: services[0]._id }).sort({ period: 1 }).lean();
      assert.deepEqual(posters.map((t) => t.period), [now], "only this month's task now");
      assert.equal(posters[0].startDate.toISOString().slice(0, 10), `${now}-10`, "month 1 starts on the project start date");
      assert.match(posters[0].description, /12 posters/);
      await rs.generateMonths(services[0]._id, inMonth(1));
      posters = await Task.find({ recurringService: services[0]._id }).sort({ period: 1 }).lean();
      assert.equal(posters[1].dueDate.toISOString().slice(0, 10), `${addMonths(now, 1)}-20`);
      assert.equal(await Task.countDocuments({ recurringService: services[1]._id }), 1, "unlimited: this month only");
      const oneTime: any[] = await Task.find({ project: created.id, recurringService: { $exists: false } }).lean();
      assert.deepEqual(oneTime.map((t) => String(t.department)), [String(web._id)], "only Web, which has no monthly work, gets the usual task");
    });

    await check("months made too early are taken back when the project is opened; worked-on ones are kept", async () => {
      const p2 = await projects.createProject(await as(pm), createProjectSchema.parse({ name: "golmoney", departments: [String(gfx._id)], status: "ACTIVE", startDate: `${now}-01`, members: [{ user: designer, department: String(gfx._id) }] }));
      const svc = await rs.createRecurringService(await as(pm), p2.id, createRecurringServiceSchema.parse({ title: "Graphic design posters", department: String(gfx._id), startPeriod: now, deliveryDay: 25, owner: designer }));
      // Old behaviour: next month (and the one after) already created.
      await rs.generateMonths(svc.id, inMonth(2));
      const [, next, after]: any[] = await months(svc.id);
      await Notification.create({ recipient: designer, type: "TASK", title: "New monthly task assigned to you", message: "x", link: `/tasks/${next._id}`, entityType: "Task", entityId: next._id });
      const { TaskComment } = await import("@/models");
      await TaskComment.create({ task: after._id, author: designer, body: "Started sketching early", kind: "COMMENT" });

      await projects.getProject(await as(pm), p2.id); // someone opens the project
      const left: any[] = await months(svc.id);
      assert.deepEqual(left.map((t) => t.period), [now, addMonths(now, 2)], "untouched next month removed; the one with a comment kept");
      assert.equal(await Notification.countDocuments({ entityId: next._id }), 0, "no link left to a removed task");
      assert.equal(await TaskActivity.countDocuments({ task: next._id }), 0);
      assert.equal((await RecurringService.findById(svc.id).lean() as any).generatedThrough, addMonths(now, 2), "never re-creates the kept month");
      // Opening it again changes nothing.
      await projects.getProject(await as(pm), p2.id);
      assert.equal((await months(svc.id)).length, 2);
    });

    await check("progress: a finished month shows 100% until the next month opens, then drops", async () => {
      const { progressFor } = await import("@/services/progress.service");
      const p3 = await projects.createProject(await as(pm), createProjectSchema.parse({ name: "Monthly only", departments: [String(gfx._id)], status: "ACTIVE", startDate: `${now}-01`, deliveryType: "MONTHLY", members: [{ user: designer, department: String(gfx._id) }],
        monthlyDeliverables: [{ title: "Posters", department: String(gfx._id), durationMonths: "", owner: designer }] }));
      const [m1]: any[] = await Task.find({ project: p3.id });
      await tasks.changeTaskStatus(await as(designer), String(m1._id), "IN_PROGRESS", "");
      await tasks.changeTaskStatus(await as(designer), String(m1._id), "IN_REVIEW", "done");
      await tasks.reviewTask(await as(head), String(m1._id), "APPROVE", "");
      await projects.getProject(await as(pm), p3.id);
      assert.equal((await progressFor([new mongoose.Types.ObjectId(p3.id)])).get(p3.id)!.percent, 100, "this month done, next month not shown yet");
      await rs.ensureProjectMonths([p3.id], inMonth(1)); // the 1st of next month: the PM (or anyone) opens the project
      const pr = (await progressFor([new mongoose.Types.ObjectId(p3.id)])).get(p3.id)!;
      assert.equal(pr.total, 2);
      assert.equal(pr.percent, 50, "the new month's task lowers progress again");
      assert.ok(await Notification.exists({ recipient: designer, title: "New monthly task assigned to you", message: new RegExp(addMonths(now, 1).slice(0, 4)) }));
    });

    await check("monthly project input is checked before anything is saved", async () => {
      const before = await Project.countDocuments();
      const base = { name: "Bad monthly", departments: [String(gfx._id)], status: "ACTIVE", deliveryType: "MONTHLY" };
      assert.equal(createProjectSchema.safeParse({ ...base, monthlyDeliverables: [] }).success, false, "monthly needs a deliverable");
      assert.equal(createProjectSchema.safeParse({ ...base, monthlyDeliverables: [{ title: "Poster", department: String(new mongoose.Types.ObjectId()) }] }).success, false, "department must be on the project");
      assert.equal(createProjectSchema.parse({ ...base, deliveryType: "ONE_TIME" }).monthlyDeliverables.length, 0);
      await assert.rejects(projects.createProject(await as(pm), createProjectSchema.parse({ ...base, monthlyDeliverables: [{ title: "Poster", department: String(gfx._id), owner: outsider }] })), /department/);
      await assert.rejects(projects.createProject(await as(pm), createProjectSchema.parse({ ...base, status: "COMPLETED", monthlyDeliverables: [{ title: "Poster", department: String(gfx._id) }] })), /Planning, Active or On hold/);
      assert.equal(await Project.countDocuments(), before, "no half-made project");
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} recurring-service checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
