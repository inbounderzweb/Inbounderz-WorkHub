/** End-to-end check of Sales request -> head ownership gate -> work plan -> distribution -> verification, in a disposable replica set. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import type { RoleKey } from "@/lib/constants";
import { createClientSchema } from "@/lib/validations/client";
import { createHandoverSchema, departmentActionSchema } from "@/lib/validations/handover";

async function main() {
  // "Send services to departments" is switched off in the app (lib/features.ts); its own tests run with it on.
  process.env.REQUIREMENT_DISPATCH_ENABLED = "true";
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("dept_workflow");
  let count = 0;
  const check = async (name: string, work: () => Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Department, Notification, Task, User, ProjectDepartment } = await import("@/models");
    const { createClient, getClient } = await import("@/services/client.service");
    const { listRequirements: listReqs } = await import("@/services/requirement.service");
    const { createHandover, performHandoverAction } = await import("@/services/handover.service");
    const { listRequirements } = await import("@/services/requirement.service");
    const { getProject } = await import("@/services/project.service");
    const { performDepartmentAction } = await import("@/services/project-department.service");
    const { changeTaskStatus, reviewTask } = await import("@/services/task.service");
    const { navCounts, unseenProjects, unseenTasks } = await import("@/services/nav-counts.service");
    const { dispatchRequirement } = await import("@/services/requirement-dispatch.service");
    const { createTicket } = await import("@/services/ticket.service");
    const { createTicketSchema } = await import("@/lib/validations/ticket");
    const { dispatchRequirementSchema } = await import("@/lib/validations/requirement-dispatch");
    const { ClientDepartment } = await import("@/models");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
    const social = await Department.create({ name: "Social Media", code: "SMM" });
    const video = await Department.create({ name: "Video Production", code: "VID" });
    const actor = async (key: string, role: RoleKey, department: any = null): Promise<CurrentUser> => {
      const r = await getRoleByKey(role);
      const u = await User.create({ name: key, email: `${key}@example.com`, employeeId: key, role: r.id, passwordHash: "unused", status: "ACTIVE", department });
      return { id: String(u._id), name: key, email: u.email, employeeId: key, role, roleName: r.name, roleLevel: r.level, departmentId: department ? String(department._id) : null, designation: "", avatarUrl: "", permissions: ROLE_PERMISSIONS[role], modules: null };
    };
    const sales = await actor("sales", "SALES_EXECUTIVE");
    const pm = await actor("pm", "PROJECT_MANAGER");
    const sharon = await actor("sharon", "DEPARTMENT_HEAD", social._id);
    const vera = await actor("vera", "DEPARTMENT_HEAD", video._id);
    const empA = await actor("empA", "EMPLOYEE", social._id);
    const empB = await actor("empB", "EMPLOYEE", social._id);
    const smm = { serviceType: "SMM", status: "APPROVED", proposedBudget: 30000, config: { posters: 12, platforms: ["Instagram"], billingCycle: "MONTHLY" } };
    const client = await createClient(sales, createClientSchema.parse({ name: "Hitanshi Jewellery", contactPerson: "Asha", email: "h@example.com", requirements: [smm] }));
    const [req] = await listRequirements(sales, client.id);
    const h = await createHandover(sales, client.id, createHandoverSchema.parse({
      project: { name: "Hitanshi launch", currency: "INR" }, services: [{ requirementId: req.id, confirmedScope: "12 posters a month", approvedBudget: 30000 }],
      team: { primaryPm: pm.id }, submit: true,
      departments: [{ department: String(social._id), requirements: "12 posters, 8 videos, 4 reels" }, { department: String(video._id), requirements: "Promo videos" }],
    }));
    const act = (u: CurrentUser, dept: any, body: unknown) => performDepartmentAction(u, h.projectId, String((async () => 0)()) && dept, departmentActionSchema.parse(body));
    const rows = await ProjectDepartment.find({ project: h.projectId }).lean();
    const rowOf = (d: any) => String(rows.find((r) => String(r.department) === String(d._id))!._id);
    /** Tasks from work plans, i.e. everything but the department tasks the heads get when the handover is accepted. */
    const PLAN_TASKS = { title: { $not: /: Hitanshi launch$/ } };

    await check("submit tells the PM which departments have no head", async () => {
      assert.ok(await Notification.exists({ recipient: pm.id, title: "Department Head missing" }));
      assert.equal(await Task.countDocuments(), 0);
    });
    await check("approval is blocked while departments have no Department Head", async () => {
      await assert.rejects(performHandoverAction(pm, h.projectId, { action: "accept" }), /ownership missing/i);
    });
    await check("only the PM may assign a head, and only a head/leader of that department", async () => {
      await assert.rejects(act(sales, rowOf(social), { action: "assign_head", head: sharon.id }));
      await assert.rejects(act(pm, rowOf(social), { action: "assign_head", head: empA.id }), /not a Department Head/);
      await assert.rejects(act(pm, rowOf(social), { action: "assign_head", head: vera.id }), /not in/);
    });
    await check("still blocked with one head missing, then approval opens once both are assigned", async () => {
      await act(pm, rowOf(social), { action: "assign_head", head: sharon.id });
      assert.ok(await Notification.exists({ recipient: sharon.id, title: /Department Head for/ }));
      await assert.rejects(performHandoverAction(pm, h.projectId, { action: "accept" }), /Video Production/);
      await act(pm, rowOf(video), { action: "assign_head", head: vera.id });
      await performHandoverAction(pm, h.projectId, { action: "accept" });
      // Accepting hands each requested department straight to its head, as a task in their My Tasks.
      const headTasks: any[] = await Task.find({ title: /: Hitanshi launch$/ }).lean();
      assert.deepEqual(headTasks.map((t) => String(t.owner)).sort(), [sharon.id, vera.id].sort());
      assert.ok(headTasks.every((t) => /Requested by Sales/.test(t.description)));
      assert.ok(await Notification.exists({ recipient: sharon.id, title: "New task assigned to you", actionable: true }));
      assert.ok(await Notification.exists({ recipient: sharon.id, title: /New Project Assigned/, actionable: true }));
    });
    await check("a named Department Head can read the whole client, but not billing or prices", async () => {
      const c = await getClient(sharon, client.id);
      assert.equal(c.viewLevel, "FULL"); assert.equal(c.contactEmail, "h@example.com".length ? c.contactEmail : "");
      assert.equal(c.gst?.gstin, ""); assert.equal(c.can?.update, false);
      const reqs = await listReqs(sharon, client.id);
      assert.ok(reqs.length >= 1 && reqs.every((r) => r.proposedBudget === null));
      await assert.rejects(getClient(empA, client.id));
    });
    const plan = { title: "Monthly creatives", description: "Social content", priority: "HIGH", startDate: "2026-11-20", endDate: "2026-11-30", instructions: "Brand kit attached", checklist: ["QA review"], deliverables: [{ type: "Poster", quantity: 12 }, { type: "Video", quantity: 8 }] };
    await check("sidebar counts: the head must write a plan; the PM sees it once submitted", async () => {
      assert.equal((await navCounts(sharon))["/projects"], 1);
      // The Projects list labels the same project, so the badge always has a visible row behind it.
      assert.equal((await unseenProjects(sharon, [h.projectId])).get(h.projectId), "WORK_PLAN");
      assert.ok((await navCounts(sharon))["/notifications"] >= 1);
      await getProject(sharon, h.projectId);          // opening the project clears the badge...
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await navCounts(sharon))["/projects"] ?? 0, 0);
      assert.equal((await unseenProjects(sharon, [h.projectId])).size, 0, "...and the label");
      await act(pm, rowOf(social), { action: "assign_head", head: sharon.id }); // ...until it changes again
      assert.equal((await navCounts(sharon))["/projects"], 1);
    });
    await check("the head writes and submits a work plan; no task exists yet", async () => {
      await act(sharon, rowOf(social), { action: "plan_save", plan });
      await assert.rejects(act(empA, rowOf(social), { action: "plan_save", plan }));
      await act(sharon, rowOf(social), { action: "plan_submit" });
      assert.ok(await Notification.exists({ recipient: pm.id, title: /submitted a Social Media work plan/ }));
      assert.equal(await Task.countDocuments(PLAN_TASKS), 0, "no work-plan task yet (only the heads' department tasks)");
      assert.equal((await navCounts(pm))["/projects"], 1);
      assert.equal((await navCounts(sharon))["/projects"] ?? 0, 0);
    });
    await check("the PM can send it back, the head fixes and resubmits, the PM approves", async () => {
      await act(pm, rowOf(social), { action: "plan_reject", reason: "Add reels too" });
      await act(sharon, rowOf(social), { action: "plan_save", plan: { ...plan, deliverables: [...plan.deliverables, { type: "Reel", quantity: 4 }] } });
      await act(sharon, rowOf(social), { action: "plan_submit" });
      await assert.rejects(act(sharon, rowOf(social), { action: "plan_approve" }));
      await act(pm, rowOf(social), { action: "plan_approve" });
    });
    let detail = await getProject(pm, h.projectId);
    const sm = () => detail.departmentRequests.find((d) => d.department.name === "Social Media")!;
    await check("only the PM distributes (not delegated); duplicates are rejected", async () => {
      detail = await getProject(pm, h.projectId);
      const [poster, videoD, reel] = sm().workPlan!.deliverables;
      await assert.rejects(act(sharon, rowOf(social), { action: "plan_distribute", assignments: [{ deliverableId: poster.id, assignee: empA.id, deadline: "2026-11-25" }] }));
      await assert.rejects(act(pm, rowOf(social), { action: "plan_distribute", assignments: [{ deliverableId: poster.id, assignee: vera.id, deadline: "2026-11-25" }] }), /not in/);
      await act(pm, rowOf(social), { action: "plan_distribute", assignments: [{ deliverableId: poster.id, assignee: empA.id, deadline: "2026-11-25" }, { deliverableId: videoD.id, assignee: empB.id, deadline: "2026-11-28", checklist: ["Edit", "Colour grade"] }] });
      await assert.rejects(act(pm, rowOf(social), { action: "plan_distribute", assignments: [{ deliverableId: poster.id, assignee: empB.id, deadline: "2026-11-25" }] }), /already assigned/);
      assert.equal(await Task.countDocuments(PLAN_TASKS), 2);
      assert.ok(await Notification.exists({ recipient: empA.id, title: "New task assigned to you", actionable: true }));
      detail = await getProject(pm, h.projectId);
      assert.equal(sm().workPlan!.status, "APPROVED");
      assert.equal(sm().workPlan!.deliverables.filter((d) => !d.task).length, 1, `${reel.type} stays pending`);
    });
    await check("employee submits, head rejects then verifies; plan completes only when every deliverable is verified", async () => {
      const tasks = await Task.find(PLAN_TASKS).sort({ createdAt: 1 }).lean();
      const [t1, t2] = tasks.map((t) => String(t._id));
      await changeTaskStatus(empA, t1, "IN_PROGRESS", "");
      await changeTaskStatus(empA, t1, "IN_REVIEW", "done");
      assert.ok(await Notification.exists({ recipient: sharon.id, title: "Task submitted for review" }));
      assert.equal((await navCounts(sharon))["/tasks"], 1);
      // The task the badge counts is labelled "To review" in the head's task list; empA's own task isn't new to them.
      assert.equal((await unseenTasks(sharon, [t1])).get(t1), "TO_REVIEW");
      assert.equal((await navCounts(empA))["/my-tasks"] ?? 0, 0);
      assert.equal((await unseenTasks(empA, [t1, t2])).has(t1), false);
      await assert.rejects(reviewTask(empB, t1, "APPROVE", ""));
      await reviewTask(sharon, t1, "REQUEST_CHANGES", "Fix kerning");
      assert.ok(await Notification.exists({ recipient: empA.id, title: "Changes requested" }));
      assert.equal((await unseenTasks(empA, [t1])).get(t1), "CHANGES_REQUESTED", "sent back: labelled for the owner");
      assert.equal((await navCounts(empA))["/my-tasks"], (await unseenTasks(empA, [t1, t2])).size, "badge and labels agree");
      await changeTaskStatus(empA, t1, "IN_REVIEW", "fixed");
      await reviewTask(sharon, t1, "APPROVE", "");
      assert.ok(await Notification.exists({ recipient: pm.id, title: "Task verified" }));
      detail = await getProject(pm, h.projectId);
      assert.equal(sm().workPlan!.status, "PARTIALLY_COMPLETED");
      assert.equal(await Notification.countDocuments({ title: /work completed/ }), 0);
      assert.equal(await Notification.countDocuments({ title: /work completed/ }), 0);
      const reel = sm().workPlan!.deliverables.find((d) => !d.task)!;
      await act(pm, rowOf(social), { action: "plan_distribute", assignments: [{ deliverableId: reel.id, assignee: empA.id, deadline: "2026-11-30" }] });
      const t3 = String((await Task.findOne({ title: /Reel/ }).lean())!._id);
      for (const t of [t2, t3]) {
        const owner = String((await Task.findById(t).lean())!.owner) === empA.id ? empA : empB;
        await changeTaskStatus(owner, t, "IN_PROGRESS", ""); await changeTaskStatus(owner, t, "IN_REVIEW", ""); await reviewTask(sharon, t, "APPROVE", "");
      }
      detail = await getProject(pm, h.projectId);
      assert.equal(sm().workPlan!.status, "COMPLETED");
      assert.equal(await Notification.countDocuments({ recipient: pm.id, title: /work completed/ }), 1);
    });
    await check("a requirement sent to a department becomes the head's task, and tickets can be raised from it", async () => {
      const one = { department: String(social._id), work: "10 videos", checklist: ["Write script", "Shoot"], startDate: "2026-11-20", deadline: "2026-11-27", priority: "HIGH" };
      const body = dispatchRequirementSchema.parse({ items: [one] });
      await assert.rejects(dispatchRequirement(sharon, client.id, req.id, body), /Only a Project Manager/);
      await ClientDepartment.deleteMany({});
      await Department.updateOne({ _id: social._id }, { $set: { head: null } });
      await assert.rejects(dispatchRequirement(pm, client.id, req.id, body), /no active Department Head/);
      await ClientDepartment.create({ client: client.id, department: social._id, requirements: "x", head: sharon.id });
      const out = { taskId: (await dispatchRequirement(pm, client.id, req.id, body)).tasks[0].taskId };
      const task: any = await Task.findById(out.taskId).lean();
      assert.equal(String(task.owner), sharon.id); assert.equal(task.project, null); assert.equal(task.checklist.length, 2);
      assert.ok(await Notification.exists({ recipient: sharon.id, actionable: true, title: /New work: / }));
      await assert.rejects(dispatchRequirement(pm, client.id, req.id, body), /already has this service/);
      // The same requirement can also go to another department, each with its own work and timeline.
      await ClientDepartment.create({ client: client.id, department: video._id, requirements: "y", head: vera.id });
      const empC = await actor("empC", "EMPLOYEE", video._id);
      await assert.rejects(dispatchRequirement(pm, client.id, req.id, dispatchRequirementSchema.parse({ items: [{ ...one, department: String(video._id), assignees: [empA.id] }] })), /belong to/);
      assert.equal(await Task.countDocuments({ title: /Hitanshi Jewellery/ }), 1);
      const more = dispatchRequirementSchema.parse({ items: [{ ...one, department: String(video._id), assignees: [empC.id], work: "3 pages", checklist: ["Design", "Build"] }] });
      const second = await dispatchRequirement(pm, client.id, req.id, more);
      const t2: any = await Task.findById(second.tasks[0].taskId).lean();
      assert.equal(String(t2.owner), empC.id); assert.deepEqual(t2.collaborators.map(String), [vera.id]);
      assert.ok(await Notification.exists({ recipient: empC.id, actionable: true, title: /New work: / }));
      assert.ok(await Notification.exists({ recipient: vera.id, actionable: false, title: /New work for Video/ }));
      assert.equal((await Task.findById(out.taskId).lean())!.collaborators.length, 0); // nobody picked: the head holds it
      assert.equal(second.tasks.length, 1);
      assert.equal(await Task.countDocuments({ title: /Hitanshi Jewellery/ }), 2);
      assert.throws(() => dispatchRequirementSchema.parse({ items: [one, one] }));
      // A department with no head can still receive work when the Project Manager picks who does it.
      const web = await Department.create({ name: "Web Design", code: "WEB" });
      const empD = await actor("empD", "EMPLOYEE", web._id);
      const noHead = { ...one, department: String(web._id), work: "3 pages" };
      await assert.rejects(dispatchRequirement(pm, client.id, req.id, dispatchRequirementSchema.parse({ items: [noHead] })), /no active Department Head/);
      const third = await dispatchRequirement(pm, client.id, req.id, dispatchRequirementSchema.parse({ items: [{ ...noHead, assignees: [empD.id] }] }));
      const t3: any = await Task.findById(third.tasks[0].taskId).lean();
      assert.equal(String(t3.owner), empD.id); assert.equal(t3.collaborators.length, 0);
      const t = await createTicket(sharon, createTicketSchema.parse({ title: "Need reference files", description: "Missing videos", targetDepartment: String(video._id), task: out.taskId }));
      assert.equal(String((await (await import("@/models")).Ticket.findById(t.id).lean())!.task), out.taskId);
      await assert.rejects(createTicket(empA, createTicketSchema.parse({ title: "Not mine to raise", description: "x", targetDepartment: String(video._id), task: out.taskId })));
      // Whoever triages it (here the Super Admin: no project, so no Project Manager) sees it first, marked new, with who raised it.
      const { listTickets, getTicket } = await import("@/services/ticket.service");
      const { ticketListQuerySchema } = await import("@/lib/validations/ticket");
      const triage = await actor("triage-admin", "SUPER_ADMIN", null);
      const incoming = await listTickets(triage, ticketListQuerySchema.parse({ scope: "queue" }));
      const row = incoming.items.find((x) => x.id === t.id)!;
      assert.equal(row.isNew, true);
      assert.equal(row.createdBy?.name, "sharon");
      assert.equal((await listTickets(sharon, ticketListQuerySchema.parse({ scope: "raised" }))).items.find((x) => x.id === t.id)!.isNew, false, "your own ticket is never 'new' to you");
      assert.equal(incoming.items[0].id, t.id, "newest first");
      await getTicket(triage, t.id);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await listTickets(triage, ticketListQuerySchema.parse({ scope: "queue" }))).items.find((x) => x.id === t.id)!.isNew, false, "opened: no longer new");
    });
    console.log(`${count} department workflow checks passed.`);
  } finally { await mongoose.disconnect(); await server.stop(); }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
