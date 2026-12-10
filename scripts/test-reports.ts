/** Reports: real services against a disposable in-memory replica set. Never touches a real database. */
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
  process.env.MONGODB_URI = server.getUri("reports");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, Project, ProjectMember, Task, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const r = await import("@/services/report.service");
    const { reportFilterSchema } = await import("@/lib/validations/report");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

    const web = await Department.create({ name: "Web", code: "WEB", color: "#16a34a" });
    const gfx = await Department.create({ name: "Design", code: "GFX", color: "#9333ea" });
    const create = async (key: string, role: RoleKey, department: mongoose.Types.ObjectId | null = null) =>
      String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id, department, joiningDate: new Date("2025-01-01") }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: u.department ? String(u.department) : null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const scopeOf = async (id: string) => r.reportScope(await as(id));
    const JAN = reportFilterSchema.parse({ from: "2026-01-01", to: "2026-01-31" });
    const F = (extra: Record<string, string> = {}) => reportFilterSchema.parse({ from: "2026-01-01", to: "2026-01-31", ...extra });

    const admin = await create("admin", "SUPER_ADMIN");
    const pm = await create("pm", "PROJECT_MANAGER");
    const pm2 = await create("pm2", "PROJECT_MANAGER");
    const webHead = await create("webhead", "DEPARTMENT_HEAD", web._id);
    const dev = await create("dev", "EMPLOYEE", web._id);
    const designer = await create("designer", "EMPLOYEE", gfx._id);
    const outsider = await create("outsider", "EMPLOYEE", gfx._id);
    await Department.updateOne({ _id: web._id }, { head: webHead });

    const a = await Project.create({ name: "Alpha", code: "PRJ-1", manager: pm, departments: [web._id, gfx._id], createdBy: pm, status: "ACTIVE", budget: 10000, currency: "INR", startDate: new Date("2026-01-01"), endDate: new Date("2026-01-31T23:59:59Z") });
    const b = await Project.create({ name: "Beta", code: "PRJ-2", manager: pm2, departments: [web._id], createdBy: pm2, status: "ACTIVE", budget: 5000, currency: "INR" });
    await ProjectMember.create({ project: a._id, user: pm, projectRole: "MANAGER", addedBy: pm });
    await ProjectMember.create({ project: b._id, user: pm2, projectRole: "MANAGER", addedBy: pm2 });
    let n = 0;
    const task = async (project: any, department: any, owner: string, title: string, extra: Record<string, unknown> = {}) =>
      String((await Task.create({ taskNumber: `TSK-${String(++n).padStart(5, "0")}`, title, project: project._id, department: department._id, owner, status: "IN_PROGRESS", createdBy: pm, ...extra }))._id);
    const entry = (user: string, start: string, hours: number, extra: Record<string, unknown> = {}) => ({ user, startedAt: new Date(start), endedAt: new Date(new Date(start).getTime() + hours * 3600_000), seconds: hours * 3600, ...extra });
    const aWeb = await task(a, web, dev, "Build site", { estimatedHours: 4, dueDate: new Date("2026-01-25") });
    const aGfx = await task(a, gfx, designer, "=SUM(1) logo", { estimatedHours: 2 });
    const bWeb = await task(b, web, dev, "Beta API");
    await Task.updateOne({ _id: aWeb }, { timeLog: [entry(dev, "2026-01-05T09:00:00Z", 3), entry(dev, "2026-01-20T09:00:00Z", 1, { addedBy: dev })], "timer.totalSeconds": 4 * 3600 });
    await Task.updateOne({ _id: aGfx }, { timeLog: [entry(designer, "2026-01-06T09:00:00Z", 2, { editedAt: new Date(), originalSeconds: 3600 })] });
    await Task.updateOne({ _id: bWeb }, { timeLog: [entry(dev, "2026-01-07T09:00:00Z", 5), entry(dev, "2025-12-20T09:00:00Z", 1)] });

    await check("hours: every entry in the period counts once, on the day it started", async () => {
      const s = await r.reportSummary(await scopeOf(admin), JAN);
      assert.equal(s.hours.total, 11 * 3600, "3 + 1 + 2 + 5; the December hour is outside the period");
      assert.equal(s.hours.project, 11 * 3600);
      assert.equal(s.hours.manual, 3600);
      assert.equal(s.hours.edited, 1);
      assert.equal(s.hours.people, 2);
      const t = await r.reportTimesheet(await scopeOf(admin), F({ kind: "MANUAL" }));
      assert.equal(t.total, 1);
      const p = (await r.reportProjects(await scopeOf(admin), JAN)).rows.find((x) => x.code === "PRJ-2")!;
      assert.equal(p.secondsInRange, 5 * 3600);
      assert.equal(p.secondsToDate, 6 * 3600, "to date includes December");
    });

    await check("labour cost uses the rate in effect on each entry's day; unpriced hours are reported, never guessed", async () => {
      const sa = await scopeOf(admin);
      await r.setCostRate(sa, { user: dev, hourlyCost: 100, effectiveFrom: "2025-12-01", note: "" });
      await r.setCostRate(sa, { user: dev, hourlyCost: 200, effectiveFrom: "2026-01-15", note: "Raise" });
      const s = await r.reportSummary(sa, JAN);
      assert.equal(s.money!.cost, 3 * 100 + 1 * 200 + 5 * 100);
      assert.equal(s.money!.unratedSeconds, 2 * 3600, "the designer has no rate");
      assert.ok(s.warnings.some((w) => /without a cost rate/.test(w)));
      const alpha = (await r.reportProjects(sa, JAN)).rows.find((x) => x.code === "PRJ-1")!;
      assert.equal(alpha.money!.costToDate, 500);
      assert.equal(alpha.money!.costComplete, false);
      assert.equal(alpha.money!.margin, null, "no margin while hours are unpriced");
      await r.setCostRate(sa, { user: designer, hourlyCost: 50, effectiveFrom: "2026-01-01", note: "" });
      const priced = (await r.reportProjects(sa, JAN)).rows.find((x) => x.code === "PRJ-1")!;
      assert.equal(priced.money!.costToDate, 600);
      assert.equal(priced.money!.margin, 9400);
      assert.equal(priced.money!.marginPct, 94);
      assert.equal(priced.money!.burnPct, 6);
    });

    await check("a project manager sees only the projects they manage, without money", async () => {
      const s = await scopeOf(pm);
      assert.equal(s.financials, false);
      const rows = (await r.reportProjects(s, JAN)).rows;
      assert.deepEqual(rows.map((x) => x.code), ["PRJ-1"]);
      assert.equal(rows[0].money, null);
      assert.equal((await r.reportSummary(s, JAN)).hours.total, 6 * 3600);
      await assert.rejects(r.reportProject(s, String(b._id), JAN), /not found/i);
      await assert.rejects(r.listCostRates(s), /can't see cost rates/i);
    });

    await check("a department head sees only their department's work, and projects only partly", async () => {
      const s = await scopeOf(webHead);
      assert.equal((await r.reportSummary(s, JAN)).hours.total, 9 * 3600, "web work only: 3 + 1 + 5");
      const rows = (await r.reportProjects(s, JAN)).rows;
      assert.ok(rows.every((x) => x.partial), "neither project is theirs to see whole");
      assert.equal(rows.find((x) => x.code === "PRJ-1")!.secondsToDate, 4 * 3600);
      const people = (await r.reportPeople(s, JAN)).rows;
      assert.ok(!people.some((p) => p.user.name === "designer"));
      const devRow = people.find((p) => p.user.name === "dev")!;
      assert.equal(devRow.capacitySeconds, 22 * 8 * 3600, "22 working days in January 2026 × 8 h");
      const depts = (await r.reportDepartments(s, JAN)).rows;
      assert.deepEqual(depts.map((d) => d.name), ["Web"]);
    });

    await check("money needs report:financials, and only a Super Admin changes rates", async () => {
      await assert.rejects(r.setCostRate(await scopeOf(pm), { user: dev, hourlyCost: 1, effectiveFrom: "2026-01-01", note: "" }), /Super Admin/);
      await assert.rejects(r.reportScope(await as(outsider)), /access to reports/i);
    });

    await check("estimates: completed tasks with an estimate, compared with all their logged time", async () => {
      await Task.updateOne({ _id: aWeb }, { status: "COMPLETED", completedAt: new Date("2026-01-24T12:00:00Z") });
      const e = await r.reportEstimates(await scopeOf(admin), JAN);
      assert.equal(e.summary.withEstimate, 1);
      assert.equal(e.rows[0].variancePct, 0);
      assert.equal(e.summary.accurate, 1);
      const s = await r.reportSummary(await scopeOf(admin), JAN);
      assert.equal(s.tasks.onTime, 1, "completed before its due date");
    });

    await check("a running timer counts up to now", async () => {
      await Task.updateOne({ _id: bWeb }, { "timer.running": true, "timer.startedAt": new Date(Date.now() - 30 * 60_000), "timer.by": dev });
      const today = new Date().toISOString().slice(0, 10);
      const s = await r.reportSummary(await scopeOf(admin), reportFilterSchema.parse({ from: today, to: today }));
      assert.equal(s.hours.runningNow, 1);
      assert.ok(Math.abs(s.hours.total - 1800) < 60);
    });

    await check("CSV: same numbers, UTF-8 for Excel, and a typed-in formula can't run", async () => {
      const csv = await r.reportCsv(await scopeOf(admin), "timesheet", JAN);
      assert.ok(csv.body.startsWith("﻿\"Date\""));
      assert.ok(csv.body.includes(`"'=SUM(1) logo"`), "formula defused");
      assert.equal(csv.body.trim().split("\r\n").length, 1 + 4, "header + the four January entries");
      const pm2Csv = await r.reportCsv(await scopeOf(pm), "projects", JAN);
      assert.ok(!pm2Csv.body.includes("Budget"), "no money columns without the permission");
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} report checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
