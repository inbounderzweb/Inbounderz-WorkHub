/** Pychard 3D backend: real services against a disposable in-memory replica set. Never touches a real database. */
/* eslint-disable @typescript-eslint/no-explicit-any -- test inputs are built loosely on purpose */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";
import { defaultStages, hintedStageKey, suggestStage } from "@/lib/stages";

async function main() {
  // Pychard is hidden in the app by default (lib/features.ts); its own tests run with it switched on.
  process.env.NEXT_PUBLIC_PYCHARD_ENABLED = "true";
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  await check("department names suggest stages, and the terminal stage takes no departments", () => {
    assert.equal(hintedStageKey("Web & Software Development"), "DEVELOPMENT");
    assert.equal(hintedStageKey("Graphic Design & Creative"), "DESIGN");
    assert.equal(hintedStageKey("Sales & Business Development"), "PLANNING");
    assert.equal(hintedStageKey("IT & Infrastructure"), "DEPLOYMENT");
    assert.equal(hintedStageKey("QA / Testing"), "TESTING");
    const stages = defaultStages([{ id: "a", name: "Web Dev" }, { id: "b", name: "Accounts" }]);
    assert.equal(suggestStage(stages, "a"), "DEVELOPMENT");
    assert.equal(suggestStage(stages, "b"), null);
    assert.deepEqual(stages.at(-1), { key: "COMPLETED", name: "Completed", enabled: true, terminal: true, departments: [] });
  });

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("pychard");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, Milestone, Project, ProjectMember, Task, TaskActivity, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const tasks = await import("@/services/task.service");
    const { pychardScope } = await import("@/services/pychard/scope");
    const analytics = await import("@/services/pychard/analytics.service");
    const workspace = await import("@/services/pychard/workspace.service");
    const { dependencyImpact } = await import("@/services/pychard/impact.service");
    const { pychardActivity } = await import("@/services/pychard/activity.service");
    const { liveSignals } = await import("@/services/pychard/live.service");
    const { pychardReport, csvCell } = await import("@/services/pychard/reports.service");
    const { pychardTime } = await import("@/services/pychard/time.service");
    const { progressFor } = await import("@/services/progress.service");
    const migration = await import("@/services/stage-migration");
    const { pychardFilterSchema, pychardActivitySchema, pychardReportSchema, pychardTimeSchema } = await import("@/lib/validations/pychard");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const web = await Department.create({ name: "Web & Software Development", code: "WEB" });
    const gfx = await Department.create({ name: "Graphic Design", code: "GFX" });
    const sales = await Department.create({ name: "Sales", code: "SAL" });
    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const scopeOf = async (id: string) => pychardScope(await as(id));
    const F = (extra: Record<string, string> = {}) => pychardFilterSchema.parse(extra);

    const admin = await create("admin", "SUPER_ADMIN");
    const pm = await create("pm", "PROJECT_MANAGER");
    const otherPm = await create("pm2", "PROJECT_MANAGER");
    const webHead = await create("webhead", "DEPARTMENT_HEAD", web._id);
    const gfxHead = await create("gfxhead", "DEPARTMENT_HEAD", gfx._id);
    const dev = await create("dev", "EMPLOYEE", web._id);
    const dev2 = await create("dev2", "EMPLOYEE", web._id);
    const designer = await create("designer", "EMPLOYEE", gfx._id);
    const outsider = await create("outsider", "EMPLOYEE", sales._id);
    await Department.updateOne({ _id: web._id }, { head: webHead });
    await Department.updateOne({ _id: gfx._id }, { head: gfxHead });

    const shop = await Project.create({ name: "Shop", code: "PRJ-1", manager: pm, departments: [web._id, gfx._id], createdBy: pm, status: "ACTIVE", startDate: new Date(Date.now() - 10 * 86400000), endDate: new Date(Date.now() + 30 * 86400000) });
    const secret = await Project.create({ name: "Secret", code: "PRJ-2", manager: otherPm, departments: [sales._id], createdBy: otherPm, status: "ACTIVE" });
    for (const [user, dept] of [[dev, web._id], [dev2, web._id], [designer, gfx._id]] as const) {
      await ProjectMember.create({ project: shop._id, user, department: dept, projectRole: "MEMBER", addedBy: pm });
    }
    const shopId = String(shop._id);
    const base = { project: shopId, description: "d", requestProjectApproval: false, priority: "MEDIUM", status: "TODO", checklist: [], dependencies: [], collaborators: [], approvalRequired: true } as any;

    let homeId = "", logoId = "", footerId = "";
    await check("a new task takes its department's suggested stage; an explicit choice wins; a bad stage is refused", async () => {
      homeId = (await tasks.createTask(await as(pm), { ...base, title: "Home page", department: String(web._id), owner: dev })).id;
      logoId = (await tasks.createTask(await as(pm), { ...base, title: "Logo", department: String(gfx._id), owner: designer, dueDate: "2020-01-01" })).id;
      footerId = (await tasks.createTask(await as(pm), { ...base, title: "Footer QA", department: String(web._id), owner: dev2, stage: "TESTING" })).id;
      assert.equal((await Task.findById(homeId))!.stage, "DEVELOPMENT");
      assert.equal((await Task.findById(homeId))!.stageSource, "SUGGESTED");
      assert.equal((await Task.findById(logoId))!.stage, "DESIGN");
      assert.equal((await Task.findById(footerId))!.stage, "TESTING");
      await assert.rejects(tasks.createTask(await as(pm), { ...base, title: "Bad stage", department: String(web._id), stage: "COMPLETED" }), /active stages/);
      await assert.rejects(tasks.createTask(await as(pm), { ...base, title: "Bad stage", department: String(web._id), stage: "NOPE" }), /active stages/);
    });

    await check("the owner can move their task between stages; a non-owner employee can't", async () => {
      await tasks.updateTask(await as(dev), homeId, { stage: "REVIEW" } as any);
      assert.equal((await Task.findById(homeId))!.stageSource, "MANUAL");
      await assert.rejects(tasks.updateTask(await as(dev2), homeId, { stage: "PLANNING" } as any), /can only|not found/i);
      await tasks.updateTask(await as(dev), homeId, { stage: "DEVELOPMENT" } as any);
      assert.ok(await TaskActivity.exists({ task: homeId, message: /Moved to stage Development/ }));
    });

    await check("stage and department progress add up to the project's progress (one formula)", async () => {
      await Task.updateOne({ _id: footerId }, { status: "COMPLETED", completedAt: new Date() });
      await Task.updateOne({ _id: logoId }, { "blocker.isBlocked": true });
      const ws = await workspace.pychardWorkspace(await scopeOf(pm), shopId);
      const project = (await progressFor([shop._id])).get(shopId)!;
      const staged = ws.stages.filter((s) => !s.terminal);
      assert.equal(staged.reduce((n, s) => n + s.progress.total, 0) + ws.unstaged.total, project.total);
      assert.equal(staged.reduce((n, s) => n + s.progress.completed, 0) + ws.unstaged.completed, project.completed);
      assert.equal(ws.project.progress.percent, project.percent);
      const st = Object.fromEntries(ws.stages.map((s) => [s.key, s.status]));
      assert.deepEqual([st.TESTING, st.DESIGN, st.DEVELOPMENT, st.IDEATION, st.COMPLETED], ["COMPLETED", "BLOCKED", "PENDING", "PENDING", "PENDING"]);
      assert.deepEqual(ws.stages.find((s) => s.key === "DEVELOPMENT")!.people.map((p) => p.name), ["dev"]);
      const o = await analytics.pychardOverview(await scopeOf(pm), F());
      const deptTotal = o.departments.reduce((n, d) => n + d.progress.total, 0);
      assert.equal(deptTotal, project.total);
    });

    await check("department towers: each department's own progress and the people working in it", async () => {
      await Task.updateOne({ _id: homeId }, { status: "IN_PROGRESS" });
      const ws = await workspace.pychardWorkspace(await scopeOf(pm), shopId);
      const d = Object.fromEntries(ws.departments.map((x) => [x.name, x]));
      assert.deepEqual(Object.keys(d).sort(), ["Graphic Design", "Web & Software Development"]);
      const project = (await progressFor([shop._id])).get(shopId)!;
      assert.equal(ws.departments.reduce((n, x) => n + x.progress.total, 0), project.total, "department totals add up to the project");
      const web1 = d["Web & Software Development"].workers.find((w) => w.user.name === "dev");
      assert.equal(web1?.status, "WORKING");
      assert.equal(web1?.current, "Home page");
      assert.equal(d["Graphic Design"].workers.find((w) => w.user.name === "designer")?.status, "BLOCKED");
      // A head of another department sees the progress but not task titles of departments they can't see.
      const gfxView = await workspace.pychardWorkspace(await scopeOf(gfxHead), shopId);
      const seen = Object.fromEntries(gfxView.departments.map((x) => [x.name, x]));
      assert.equal(seen["Web & Software Development"].workers.find((w) => w.user.name === "dev")?.current, null);
    });

    await check("department card: hours, dates, status counts and what is pending", async () => {
      const hour = 3600_000;
      const t0 = new Date(Date.now() - 5 * hour);
      await Task.updateOne({ _id: homeId }, {
        estimatedHours: 4,
        startDate: new Date(Date.now() - 2 * 86400000),
        dueDate: new Date(Date.now() + 3 * 86400000),
        $push: { timeLog: { $each: [
          { user: dev, startedAt: t0, endedAt: new Date(t0.getTime() + hour), seconds: 3600 },
          { user: dev2, startedAt: t0, endedAt: new Date(t0.getTime() + hour / 2), seconds: 1800 },
        ] } },
        "timer.totalSeconds": 5400,
      });
      await Task.updateOne({ _id: footerId }, { estimatedHours: 2 });
      const ws = await workspace.pychardWorkspace(await scopeOf(pm), shopId);
      const d = Object.fromEntries(ws.departments.map((x) => [x.name, x]));
      const webInfo = d["Web & Software Development"].info;
      assert.equal(webInfo.time.loggedSeconds, 5400, "all logged time counts, whoever logged it");
      assert.equal(webInfo.time.estimatedHours, 6);
      assert.equal(webInfo.time.remainingEstimateHours, 4, "only open tasks count as remaining");
      assert.equal(webInfo.byStatus.IN_PROGRESS, 1);
      assert.equal(webInfo.byStatus.COMPLETED, 1);
      assert.equal(webInfo.completedLast7Days, 1);
      assert.equal(webInfo.dates.firstWork, t0.toISOString());
      assert.ok(webInfo.dates.plannedStart && webInfo.dates.plannedEnd, "dates fall back to the tasks");
      assert.equal(webInfo.dates.plannedFrom, "TASKS");
      assert.equal(webInfo.dates.completedOn, null, "not complete while a task is open");
      assert.equal(webInfo.head?.name, "webhead");
      // dev2's only task here is completed, so the 30 minutes they logged on dev's task count as "former".
      assert.equal(webInfo.time.formerSeconds, 1800);
      const devRow = d["Web & Software Development"].workers.find((w) => w.user.name === "dev")!;
      const pmScope = await scopeOf(pm);
      assert.equal(devRow.loggedSeconds, pmScope.can.contributions ? 3600 : null, "individual hours follow the contributions permission");
      const gfxInfo = d["Graphic Design"].info;
      assert.deepEqual(gfxInfo.pending.map((p) => p.kind).slice(0, 2), ["BLOCKED", "OVERDUE"]);
      assert.equal(gfxInfo.pending.find((p) => p.kind === "OVERDUE")!.items[0].title, "Logo");
      assert.equal(gfxInfo.time.loggedSeconds, 0);
      // A head of another department gets the counts but not the task names.
      const webView = await workspace.pychardWorkspace(await scopeOf(webHead), shopId);
      const other = webView.departments.find((x) => x.name === "Graphic Design")!.info;
      assert.equal(other.detail, false);
      assert.equal(other.pending.find((p) => p.kind === "BLOCKED")!.count, 1);
      assert.deepEqual(other.pending.find((p) => p.kind === "BLOCKED")!.items, []);
      const self = webView.departments.find((x) => x.name === "Web & Software Development")!;
      assert.equal(self.info.detail, true);
    });

    await check("health explains itself: overdue and blocked work puts a project at risk", async () => {
      const o = await analytics.pychardOverview(await scopeOf(pm), F());
      const row = o.projects.find((p) => p.id === shopId)!;
      assert.equal(row.health, "AT_RISK");
      assert.ok(row.reasons.some((r) => /overdue/.test(r)) && row.reasons.some((r) => /blocked/.test(r)));
      await Project.updateOne({ _id: secret._id }, { endDate: new Date(Date.now() - 3 * 86400000) });
      const a = await analytics.pychardOverview(await scopeOf(admin), F());
      assert.equal(a.projects.find((p) => p.code === "PRJ-2")!.health, "DELAYED");
      assert.equal(a.totals.delayed, 1);
    });

    await check("project isolation: an employee sees only projects they work on, even by id", async () => {
      const o = await analytics.pychardOverview(await scopeOf(outsider), F());
      assert.equal(o.projects.length, 0);
      await assert.rejects(workspace.pychardWorkspace(await scopeOf(outsider), shopId), /not found/i);
      await assert.rejects(dependencyImpact(await scopeOf(outsider), shopId), /not found/i);
      await assert.rejects(workspace.pychardWorkspace(await scopeOf(pm), String(secret._id)), /not found/i);
      const filtered = await analytics.pychardOverview(await scopeOf(pm), F({ project: String(secret._id) }));
      assert.equal(filtered.projects.length, 0, "a filter can't widen scope");
      assert.ok(!(await analytics.pychardOverview(await scopeOf(pm), F())).filters.projects.some((p) => p.code === "PRJ-2"));
    });

    await check("department isolation: a head sees their own department, not another's", async () => {
      await analytics.pychardDepartment(await scopeOf(webHead), String(web._id), F());
      await assert.rejects(analytics.pychardDepartment(await scopeOf(webHead), String(gfx._id), F()), /not found/i);
      const o = await analytics.pychardOverview(await scopeOf(webHead), F());
      assert.deepEqual(o.departments.map((d) => d.name), ["Web & Software Development"]);
      const all = await analytics.pychardOverview(await scopeOf(pm), F());
      assert.equal(all.departments.length, 2, "Project Managers see every department");
    });

    await check("contributions: own always; others need the permission and the department in scope", async () => {
      await analytics.pychardContribution(await scopeOf(dev), dev, F());
      await assert.rejects(analytics.pychardContribution(await scopeOf(dev), dev2, F()), /can't view/);
      await analytics.pychardContribution(await scopeOf(webHead), dev, F());
      await assert.rejects(analytics.pychardContribution(await scopeOf(webHead), designer, F()), /not found/i);
      const c = await analytics.pychardContribution(await scopeOf(pm), dev2, F());
      assert.equal(c.completed.total, 1);
      assert.equal(c.completed.verified, 0, "completed without review is not counted as verified");
      const people = (await analytics.pychardDepartment(await scopeOf(gfxHead), String(gfx._id), F())).people;
      assert.equal(people.find((p) => p.user.name === "designer")!.overdue, 1);
    });

    await check("individual deny override removes Pychard entirely; a grant adds a section", async () => {
      await access.setUserPermission(await as(admin), dev, { permission: "pychard:view", effect: "deny", reason: "test reason", expiresAt: null });
      await assert.rejects(scopeOf(dev), /access to Pychard/);
      await access.setUserPermission(await as(admin), dev, { permission: "pychard:view", effect: "inherit", reason: "test reason", expiresAt: null });
      await access.setUserPermission(await as(admin), dev, { permission: "pychard:contributions", effect: "allow", reason: "test reason", expiresAt: null });
      await analytics.pychardContribution(await scopeOf(dev), dev2, F());
      await assert.rejects(analytics.pychardContribution(await scopeOf(dev), designer, F()), /not found/i, "a grant still respects department scope");
    });

    await check("stage configuration: rename keeps keys, reorder, disable, add; no removal; Completed stays last", async () => {
      const ws = await workspace.pychardWorkspace(await scopeOf(pm), shopId);
      const list = ws.stageConfig.map((s) => ({ key: s.key, name: s.name, enabled: s.enabled, departments: s.departments }));
      const renamed = list.map((s) => (s.key === "DEVELOPMENT" ? { ...s, name: "Build" } : s.key === "IDEATION" ? { ...s, enabled: false } : s));
      const completed = renamed.find((s) => s.key === "COMPLETED")!;
      const saved = await workspace.updateProjectStages(await scopeOf(pm), shopId, { stages: [completed, ...renamed.filter((s) => s.key !== "COMPLETED"), { name: "Launch prep", enabled: true, departments: [] }] });
      assert.equal(saved.at(-1)!.key, "COMPLETED");
      assert.equal(saved.find((s) => s.key === "DEVELOPMENT")!.name, "Build");
      assert.ok(saved.some((s) => s.name === "Launch prep" && /^S_/.test(s.key)));
      assert.equal((await Task.findById(homeId))!.stage, "DEVELOPMENT", "tasks keep their stage through a rename");
      const after = await workspace.pychardWorkspace(await scopeOf(pm), shopId);
      assert.ok(!after.stages.some((s) => s.key === "IDEATION"), "disabled stages leave the workflow");
      await assert.rejects(workspace.updateProjectStages(await scopeOf(pm), shopId, { stages: saved.slice(1).map((s) => ({ ...s })) }), /can't be removed/);
      await assert.rejects(workspace.updateProjectStages(await scopeOf(webHead), shopId, { stages: saved }), /Only the project's manager/);
      await assert.rejects(workspace.updateProjectStages(await scopeOf(pm), shopId, { stages: saved.map((s) => (s.terminal ? s : { ...s, enabled: false })) }), /at least one active stage/);
      await assert.rejects(workspace.updateProjectStages(await scopeOf(pm), shopId, { stages: saved.map((s) => (s.key === "DESIGN" || s.key === "TESTING" ? { ...s, departments: [String(gfx._id)] } : s)) }), /only one stage/);
      await assert.rejects(tasks.createTask(await as(pm), { ...base, title: "Into a disabled stage", department: String(web._id), stage: "IDEATION" }), /active stages/);
      const tasksIn = await workspace.pychardStageTasks(await scopeOf(pm), shopId, "DESIGN");
      assert.deepEqual(tasksIn.map((t) => [t.title, t.isOverdue, t.isBlocked]), [["Logo", true, true]]);
    });

    await check("dependency impact follows the chain and flags milestones and the deadline", async () => {
      const ms = await Milestone.create({ project: shop._id, title: "Launch", dueDate: new Date(Date.now() + 20 * 86400000) });
      const a = (await tasks.createTask(await as(pm), { ...base, title: "API", department: String(web._id), owner: dev, dueDate: new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10) })).id;
      const b = (await tasks.createTask(await as(pm), { ...base, title: "Frontend", department: String(web._id), owner: dev, dependencies: [a], milestone: String(ms._id), dueDate: new Date(Date.now() + 29 * 86400000).toISOString().slice(0, 10) })).id;
      const c = (await tasks.createTask(await as(pm), { ...base, title: "Release", department: String(web._id), owner: dev2, dependencies: [b] })).id;
      const r = await dependencyImpact(await scopeOf(pm), shopId);
      const root = r.roots.find((x) => x.task.id === a)!;
      assert.equal(root.reason, "OVERDUE");
      assert.ok(root.daysLate! >= 4);
      assert.deepEqual(root.affectedTasks.map((t) => [t.id, t.depth]), [[b, 1], [c, 2]]);
      assert.deepEqual(root.affectedMilestones.map((m) => m.title), ["Launch"]);
      assert.equal(root.threatensDeadline, true);
      assert.ok(r.roots.some((x) => x.task.id === logoId && x.reason === "BLOCKED"));
    });

    await check("activity feed: scoped, filterable, and hides time-entry edits", async () => {
      await TaskActivity.create({ task: homeId, project: shop._id, actor: dev, action: "UPDATED", message: "Changed a time entry" });
      const feed = await pychardActivity(await scopeOf(pm), pychardActivitySchema.parse({ project: shopId }));
      assert.ok(feed.items.length > 0);
      assert.ok(feed.items.every((i) => i.project?.id === shopId && i.actor && i.entity.id && i.createdAt));
      assert.ok(!feed.items.some((i) => i.description === "Changed a time entry"));
      const created = await pychardActivity(await scopeOf(pm), pychardActivitySchema.parse({ kind: "created" }));
      assert.ok(created.items.every((i) => ["CREATED", "SUBTASK_ADDED"].includes(i.action)));
      const gfxOnly = await pychardActivity(await scopeOf(pm), pychardActivitySchema.parse({ department: String(gfx._id) }));
      assert.ok(gfxOnly.items.length && gfxOnly.items.every((i) => i.department?.id === String(gfx._id)));
      await assert.rejects(pychardActivity(await scopeOf(pm), pychardActivitySchema.parse({ project: String(secret._id) })), /not found/i);
      const theirs = await pychardActivity(await scopeOf(otherPm), pychardActivitySchema.parse({}));
      assert.ok(theirs.items.every((i) => i.project?.id === String(secret._id)), "another manager sees none of this project");
      await assert.rejects(pychardActivity(await scopeOf(dev2), pychardActivitySchema.parse({})), /access to this part/);
    });

    await check("live signals: only projects the person can see, and only after a change", async () => {
      const since = new Date();
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual((await liveSignals(await scopeOf(pm), since, null)).projects, []);
      await Task.updateOne({ _id: homeId }, { title: "Home page v2" });
      await Project.updateOne({ _id: secret._id }, { notes: "changed" });
      assert.deepEqual((await liveSignals(await scopeOf(pm), since, null)).projects, [shopId]);
      assert.deepEqual((await liveSignals(await scopeOf(outsider), since, null)).projects, []);
      assert.deepEqual((await liveSignals(await scopeOf(admin), since, null)).projects.sort(), [shopId, String(secret._id)].sort());
    });

    await check("reports: permission-gated, scoped, and safe to open in a spreadsheet", async () => {
      assert.equal(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
      assert.equal(csvCell("@sum"), `"'@sum"`);
      const r = await pychardReport(await scopeOf(pm), pychardReportSchema.parse({ type: "projects" }));
      assert.ok(r.body.includes("Shop") && !r.body.includes("Secret"));
      assert.ok(r.body.split("\r\n")[0].includes("Budget"));
      const head = await pychardReport(await scopeOf(webHead), pychardReportSchema.parse({ type: "projects" }));
      assert.ok(!head.body.split("\r\n")[0].includes("Budget"), "no budget column without the financials permission");
      await assert.rejects(pychardReport(await scopeOf(dev2), pychardReportSchema.parse({ type: "projects" })), /export/);
      const delayed = await pychardReport(await scopeOf(pm), pychardReportSchema.parse({ type: "delayed" }));
      assert.ok(delayed.body.includes("Logo") && delayed.body.includes("API"));
    });

    await check("migration: dry run writes nothing, apply stages only empty tasks, revert undoes only its own", async () => {
      await Task.create({ taskNumber: "OLD-1", title: "Old web task", project: shop._id, department: web._id, status: "TODO", createdBy: pm });
      const accounts = await Department.create({ name: "Accounts", code: "ACC" });
      await Task.create({ taskNumber: "OLD-2", title: "Old accounts task", project: shop._id, department: accounts._id, status: "TODO", createdBy: pm });
      const dry = await migration.migrateTaskStages(false);
      assert.equal(dry.staged, 1);
      assert.equal((await Task.findOne({ taskNumber: "OLD-1" }))!.stage, null);
      await migration.migrateTaskStages(true);
      assert.equal((await Task.findOne({ taskNumber: "OLD-1" }))!.stage, "DEVELOPMENT");
      assert.equal((await Task.findOne({ taskNumber: "OLD-2" }))!.stage, null, "no suggestion → stays unstaged");
      assert.equal((await migration.migrateTaskStages(true)).staged, 0, "idempotent");
      const before = (await Task.findById(footerId))!.stage;
      assert.equal((await migration.revertStageMigration(true)).tasks, 1);
      assert.equal((await Task.findOne({ taskNumber: "OLD-1" }))!.stage, null);
      assert.equal((await Task.findById(footerId))!.stage, before, "stages people chose are untouched");
    });

    await check("existing task screens still work for tasks without a stage", async () => {
      const old = await Task.findOne({ taskNumber: "OLD-1" });
      const detail = await tasks.getTask(await as(pm), String(old!._id));
      assert.equal(detail.stage, null);
      assert.equal(detail.stageName, null);
      const named = await tasks.getTask(await as(pm), homeId);
      assert.equal(named.stageName, "Build");
    });

    await check("time spent: totals by project, department, employee, client and work type; scoped and dated", async () => {
      const { Ticket } = await import("@/models");
      const now = Date.now();
      const min = 60_000;
      // Earlier checks left 1h (dev) + 30m (dev2) on "Home page", 5 hours ago. Add:
      await Task.updateOne({ _id: homeId }, { $push: { timeLog: { user: dev, startedAt: new Date(now - 60 * 86400000), endedAt: new Date(now - 60 * 86400000 + 2 * 3600_000), seconds: 7200 } } });
      await Task.create({ taskNumber: "MON-1", title: "Posters – December", project: shop._id, department: web._id, status: "IN_PROGRESS", createdBy: pm, recurringService: new mongoose.Types.ObjectId(), period: "2026-12",
        timeLog: [{ user: dev, startedAt: new Date(now - 60 * min), endedAt: new Date(now - 50 * min), seconds: 600 }] });
      await Task.updateOne({ _id: logoId }, { timer: { running: true, startedAt: new Date(now - 10 * min), by: designer, totalSeconds: 0 } });
      await Ticket.create({ ticketNumber: "TKT-T1", title: "Banner fix", project: shop._id, targetDepartment: gfx._id, createdBy: pm, assignee: designer,
        timeLog: [{ user: designer, startedAt: new Date(now - 30 * min), endedAt: new Date(now - 10 * min), seconds: 1200 }] });
      await Task.create({ taskNumber: "SEC-1", title: "Secret work", project: secret._id, status: "IN_PROGRESS", createdBy: otherPm,
        timeLog: [{ user: outsider, startedAt: new Date(now - 60 * min), endedAt: new Date(now - 10 * min), seconds: 9999 }] });
      const T = (extra: Record<string, string> = {}) => pychardTimeSchema.parse(extra);
      const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) <= 5, `${what}: ${actual} ≠ ${expected}`);

      const t = await pychardTime(await scopeOf(pm), T());
      near(t.totalSeconds, 3600 + 1800 + 600 + 1200 + 600, "total in the last 30 days, running timer included");
      assert.equal(t.runningNow, 1);
      near(t.byKind.oneTime, 3600 + 1800 + 600, "one-time tasks");
      assert.equal(t.byKind.monthly, 600, "monthly recurring tasks");
      assert.equal(t.byKind.tickets, 1200, "tickets");
      assert.deepEqual(t.byProject.map((p) => p.code), ["PRJ-1"], "another manager's project never shows");
      const dept = Object.fromEntries(t.byDepartment.map((d) => [d.name, d.seconds]));
      assert.equal(dept["Web & Software Development"], 6000);
      near(dept["Graphic Design"], 1800, "ticket time counts for its target department");
      assert.deepEqual(t.byClient.map((c) => c.name), ["No client"]);
      assert.equal(t.trend.unit, "day");
      near(t.trend.points.reduce((a, p) => a + p.seconds, 0), t.totalSeconds, "trend adds up to the total");
      if (t.seesEveryone) assert.equal(t.byEmployee.find((e) => e.user.name === "dev")!.seconds, 4200);

      const all = await pychardTime(await scopeOf(pm), T({ period: "all" }));
      near(all.totalSeconds, t.totalSeconds + 7200, "all time includes the old session");
      assert.equal(all.trend.unit, "month");

      const onlyDev = await pychardTime(await scopeOf(pm), T({ employee: dev }));
      assert.equal(onlyDev.totalSeconds, 4200, "employee filter keeps only that person's sessions");

      const head = await pychardTime(await scopeOf(webHead), T());
      assert.deepEqual(head.byDepartment.map((d) => d.name), ["Web & Software Development"], "a head sees their own department's hours");
      assert.equal(head.totalSeconds, 6000);

      const self = await pychardTime(await scopeOf(dev2), T());
      assert.equal(self.seesEveryone, false);
      assert.deepEqual(self.byEmployee.map((e) => [e.user.name, e.seconds]), [["dev2", 1800]], "without the permission, only your own hours by name");
      assert.equal(self.othersSeconds, self.totalSeconds - 1800);

      const csvTime = await pychardReport(await scopeOf(pm), pychardReportSchema.parse({ type: "time" }));
      assert.ok(csvTime.body.startsWith(`"Grouping","Name","Hours"`));
      assert.ok(csvTime.body.includes(`"Department","Web & Software Development","1.67"`));
      assert.ok(!csvTime.body.includes("Secret"));
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} Pychard checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
