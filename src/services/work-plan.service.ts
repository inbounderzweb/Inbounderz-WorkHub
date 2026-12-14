import "server-only";
import { Types, type ClientSession } from "mongoose";
import type { CurrentUser } from "@/lib/auth/current-user";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { withTransaction } from "@/lib/transaction";
import { hasPermission } from "@/lib/permissions";
import type { DepartmentActionInput } from "@/lib/validations/handover";
import type { WorkPlanDisplayStatus } from "@/lib/constants";
import { Department, PMAssignment, Project, ProjectDepartment, ProjectMember, Task, TaskActivity, User } from "@/models";
import { accessContext, canViewProject } from "./access";
import { oid } from "./scope";
import { refreshProjectProgress } from "./progress.service";
import { generateTaskNumber } from "./task.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

const toDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const toEnd = (s: string | null | undefined) => (s ? new Date(`${s}T23:59:59.000Z`) : null);
const ev = (actor: string, action: string, note = "") => ({ at: new Date(), actor: oid(actor), action, note });
const PRE_ACCEPT = ["DRAFT", "HANDOVER_PENDING"];
const DEAD = ["CANCELLED", "COMPLETED"];
const HEAD_ROLES = ["DEPARTMENT_HEAD", "TEAM_LEADER"];

export type WorkflowAction = Extract<DepartmentActionInput, { action: "assign_head" | "plan_save" | "plan_submit" | "plan_approve" | "plan_reject" | "plan_distribute" }>;
export const isWorkflowAction = (i: DepartmentActionInput): i is WorkflowAction => i.action === "assign_head" || i.action.startsWith("plan_");

/** Who the person is on this project: the owning (or still-nominated) Project Manager, or the department's head. */
export async function projectRoles(user: CurrentUser, project: any, row: { head?: unknown; department?: any }) {
  const admin = user.role === "SUPER_ADMIN";
  const manage = admin || (user.role === "PROJECT_MANAGER" && String(project.manager?._id ?? project.manager ?? "") === user.id);
  let pendingPm = false;
  if (!manage && user.role === "PROJECT_MANAGER" && PRE_ACCEPT.includes(project.status)) {
    pendingPm = !!(await PMAssignment.exists({ project: project._id, isCurrent: true, primaryPm: oid(user.id) }));
  }
  const head = String(row.head ?? row.department?.head ?? "");
  return { manage, pendingPm, isHead: !!head && head === user.id, headId: head };
}

/** Every non-rejected department must have an active head before the project can be approved. */
export async function departmentOwnership(projectId: any) {
  const rows: any[] = await ProjectDepartment.find({ project: projectId, "review.status": { $ne: "REJECTED" } })
    .populate("department", "name head status").populate("head", "name status").lean();
  const fallbackIds = rows.filter((r) => !r.head && r.department?.head).map((r) => r.department.head);
  const fallback: any[] = fallbackIds.length ? await User.find({ _id: { $in: fallbackIds } }).select("name status").lean() : [];
  return rows.map((r) => {
    const person = r.head ?? fallback.find((u) => String(u._id) === String(r.department?.head)) ?? null;
    const ok = !!person && person.status === "ACTIVE";
    return { rowId: String(r._id), departmentId: r.department?._id ? String(r.department._id) : null, headId: person ? String(person._id) : null, department: r.department?.name ?? "Department", head: person?.name ?? null, ok, reason: !person ? "Department Head not assigned" : ok ? "" : `${person.name} is inactive` };
  });
}

async function projectManagerIds(project: any): Promise<string[]> {
  const members = await ProjectMember.find({ project: project._id, projectRole: "MANAGER", isActive: true }).select("user").lean();
  const pending = await PMAssignment.find({ project: project._id, isCurrent: true }).select("primaryPm").lean();
  return [...new Set([project.manager, ...members.map((m: any) => m.user), ...pending.map((p: any) => p.primaryPm)].filter(Boolean).map(String))];
}

/** Rolls a plan's stored status up with the state of its tasks. */
export function planDisplayStatus(plan: any): WorkPlanDisplayStatus | null {
  if (!plan?.status) return null;
  if (plan.status !== "APPROVED") return plan.status;
  const ds: any[] = plan.deliverables ?? [];
  const done = ds.filter((d) => d.task?.status === "COMPLETED").length;
  if (ds.length && done === ds.length) return "COMPLETED";
  if (done) return "PARTIALLY_COMPLETED";
  if (ds.some((d) => d.task && !["TODO", "BACKLOG"].includes(d.task.status))) return "IN_PROGRESS";
  return "APPROVED";
}

async function loadRow(user: CurrentUser, projectId: string, rowId: string) {
  if (!hasPermission(user, "project:read")) throw forbidden();
  const project: any = await Project.findById(projectId).lean();
  if (!project || !canViewProject(await accessContext(user), project)) throw notFound("Project not found");
  if (project.isArchived) throw conflict("Unarchive this project before changing it");
  if (DEAD.includes(project.status)) throw conflict("This project is closed");
  const row: any = await ProjectDepartment.findOne({ _id: oid(rowId), project: project._id }).populate("department", "name head teamLeaders status").lean();
  if (!row) throw notFound("Department request not found");
  return { project, row, who: await projectRoles(user, project, row) };
}

export async function performWorkflowAction(user: CurrentUser, projectId: string, rowId: string, input: WorkflowAction) {
  const { project, row, who } = await loadRow(user, projectId, rowId);
  const dept = row.department;
  const link = `/projects/${project._id}`;
  const accepted = !PRE_ACCEPT.includes(project.status);
  const plan = row.workPlan ?? {};
  const planStatus: string | null = plan.status ?? null;
  if (input.action === "assign_head") {
    if (!who.manage && !who.pendingPm) throw forbidden("Only the Project Manager can assign a Department Head");
    if (project.status === "DRAFT") throw conflict("Submit the request before assigning Department Heads");
    if (row.review?.status === "REJECTED") throw conflict("This department was rejected");
    const person: any = await User.findById(input.head).select("name status department role").populate("role", "key").lean();
    if (!person || person.status !== "ACTIVE") throw unprocessable("Choose an active person", { head: "Choose an active person" });
    if (String(person.department ?? "") !== String(dept._id)) throw unprocessable(`${person.name} is not in ${dept.name}`, { head: `${person.name} is not in ${dept.name}` });
    if (!HEAD_ROLES.includes(person.role?.key)) throw unprocessable(`${person.name} is not a Department Head or Team Leader`, { head: "Choose a Department Head or Team Leader" });
    await withTransaction(async (session: ClientSession | undefined) => {
      await ProjectDepartment.updateOne({ _id: row._id }, { $set: { head: person._id, headAssignedBy: oid(user.id), headAssignedAt: new Date() }, $push: { events: ev(user.id, "head_assigned", person.name) } }, { session });
      // Membership gives the head sight of the project and makes them the department's lead on it.
      await ProjectMember.updateOne(
        { project: project._id, user: person._id },
        { $set: { projectRole: "LEAD", isActive: true, leftAt: null, department: dept._id }, $setOnInsert: { joinedAt: new Date(), addedBy: oid(user.id) } },
        { upsert: true, session }
      );
      await Project.updateOne({ _id: project._id }, { $addToSet: { departments: dept._id } }, { session });
    });
    await recordAudit({ actorId: user.id, action: "project.department_head_assign", entityType: "Project", entityId: project._id, summary: `${user.name} assigned ${person.name} as ${dept.name} Department Head on ${project.code}` });
    await notify({ recipients: [person._id], actorId: user.id, type: "PROJECT", actionable: accepted, link, entityType: "Project", entityId: project._id, title: `You are the ${dept.name} Department Head for ${project.name}`, message: accepted ? "Review the requirements and create your department work plan." : "The project is awaiting approval. You will be notified when it is approved." });
    return { head: person.name };
  }

  if (row.review?.status === "REJECTED") throw conflict("This department was rejected");
  if (!accepted) throw conflict("Approve the project first. Work plans start once the Project Manager has approved it.");
  const editor = who.isHead || who.manage;

  if (input.action === "plan_save" || input.action === "plan_submit") {
    if (!editor) throw forbidden("Only the department's head or the Project Manager can write the work plan");
    if (planStatus && planStatus !== "DRAFT") throw conflict(planStatus === "APPROVED" ? "The work plan is already approved" : "The work plan is waiting for Project Manager review");
    if (input.action === "plan_save") {
      const p = input.plan;
      await ProjectDepartment.updateOne({ _id: row._id }, {
        $set: { "workPlan.status": "DRAFT", "workPlan.title": p.title, "workPlan.description": p.description, "workPlan.priority": p.priority, "workPlan.startDate": toDate(p.startDate), "workPlan.endDate": toEnd(p.endDate), "workPlan.instructions": p.instructions, "workPlan.checklist": p.checklist, "workPlan.deliverables": p.deliverables },
        $push: { events: ev(user.id, "plan_saved", p.title) },
      });
      return { status: "DRAFT" };
    }
    if (!plan.deliverables?.length) throw unprocessable("Save the work plan with at least one deliverable first");
    const res = await ProjectDepartment.updateOne({ _id: row._id, "workPlan.status": "DRAFT" }, { $set: { "workPlan.status": "PENDING_PM_APPROVAL", "workPlan.submittedBy": oid(user.id), "workPlan.submittedAt": new Date(), "workPlan.note": "" }, $push: { events: ev(user.id, "plan_submitted", plan.title) } });
    if (!res.matchedCount) throw conflict("The work plan changed in the meantime. Reload and try again.");
    await recordAudit({ actorId: user.id, action: "project.work_plan_submit", entityType: "Project", entityId: project._id, summary: `${user.name} submitted the ${dept.name} work plan "${plan.title}" on ${project.code}` });
    await notify({ recipients: await projectManagerIds(project), actorId: user.id, type: "PROJECT", actionable: true, link, entityType: "Project", entityId: project._id, title: `${user.name} submitted a ${dept.name} work plan`, message: `${project.name}: "${plan.title}". Review and assign the required deliverables.` });
    return { status: "PENDING_PM_APPROVAL" };
  }

  if (input.action === "plan_approve" || input.action === "plan_reject") {
    if (!who.manage) throw forbidden("Only the Project Manager reviews work plans");
    if (planStatus !== "PENDING_PM_APPROVAL") throw conflict("There is no work plan waiting for review");
    if (input.action === "plan_reject") {
      const res = await ProjectDepartment.updateOne({ _id: row._id, "workPlan.status": "PENDING_PM_APPROVAL" }, { $set: { "workPlan.status": "DRAFT", "workPlan.note": input.reason }, $push: { events: ev(user.id, "plan_changes_requested", input.reason) } });
      if (!res.matchedCount) throw conflict("The work plan changed in the meantime. Reload and try again.");
      await recordAudit({ actorId: user.id, action: "project.work_plan_reject", entityType: "Project", entityId: project._id, summary: `${user.name} sent the ${dept.name} work plan back on ${project.code}: ${input.reason.slice(0, 200)}` });
      await notify({ recipients: [row.workPlan?.submittedBy ?? who.headId], actorId: user.id, type: "PROJECT", actionable: true, link, entityType: "Project", entityId: project._id, title: `Changes requested on the ${dept.name} work plan`, message: `${project.name}: ${input.reason.slice(0, 200)}` });
      return { status: "DRAFT" };
    }
    const set: Record<string, unknown> = { "workPlan.status": "APPROVED", "workPlan.approvedBy": oid(user.id), "workPlan.approvedAt": new Date(), "workPlan.delegated": input.delegate, "workPlan.note": input.note };
    if (input.plan) Object.assign(set, { "workPlan.title": input.plan.title, "workPlan.description": input.plan.description, "workPlan.priority": input.plan.priority, "workPlan.startDate": toDate(input.plan.startDate), "workPlan.endDate": toEnd(input.plan.endDate), "workPlan.instructions": input.plan.instructions, "workPlan.checklist": input.plan.checklist, "workPlan.deliverables": input.plan.deliverables });
    if (row.review?.status === "PENDING") Object.assign(set, { "review.status": "APPROVED", "review.by": oid(user.id), "review.at": new Date() });
    const res = await ProjectDepartment.updateOne({ _id: row._id, "workPlan.status": "PENDING_PM_APPROVAL" }, { $set: set, $push: { events: ev(user.id, "plan_approved", input.note) } });
    if (!res.matchedCount) throw conflict("The work plan changed in the meantime. Reload and try again.");
    await recordAudit({ actorId: user.id, action: "project.work_plan_approve", entityType: "Project", entityId: project._id, summary: `${user.name} approved the ${dept.name} work plan on ${project.code}${input.delegate ? " and delegated distribution to the Department Head" : ""}` });
    await notify({ recipients: [row.workPlan?.submittedBy ?? who.headId, who.headId], actorId: user.id, type: "PROJECT", actionable: input.delegate, link, entityType: "Project", entityId: project._id, title: `${dept.name} work plan approved`, message: input.delegate ? `${project.name}: you may now assign the deliverables to your team.` : `${project.name}: the Project Manager will assign the deliverables.` });
    return { status: "APPROVED" };
  }

  // plan_distribute
  if (!(who.manage || (who.isHead && plan.delegated))) throw forbidden("Only the Project Manager (or a Department Head the plan was delegated to) can assign deliverables");
  if (planStatus !== "APPROVED") throw conflict("Approve the work plan before assigning deliverables");
  const ids = input.assignments.map((a) => a.deliverableId);
  if (new Set(ids).size !== ids.length) throw unprocessable("A deliverable was listed twice", { assignments: "Duplicate deliverable" });
  const byId = new Map<string, any>((plan.deliverables ?? []).map((d: any) => [String(d._id), d]));
  const people: any[] = await User.find({ _id: { $in: input.assignments.map((a) => oid(a.assignee)) } }).select("name status department").lean();
  const personOf = (id: string) => people.find((p) => String(p._id) === id);
  input.assignments.forEach((a, i) => {
    const d = byId.get(a.deliverableId);
    if (!d) throw unprocessable("A deliverable was not found", { [`assignments.${i}.deliverableId`]: "Deliverable not found" });
    if (d.task) throw conflict(`"${d.quantity} × ${d.type}" is already assigned`);
    const p = personOf(a.assignee);
    if (!p || p.status !== "ACTIVE") throw unprocessable("Choose an active team member", { [`assignments.${i}.assignee`]: "Choose an active team member" });
    if (String(p.department ?? "") !== String(dept._id)) throw unprocessable(`${p.name} is not in ${dept.name}`, { [`assignments.${i}.assignee`]: `${p.name} is not in ${dept.name}` });
  });

  const created: { id: Types.ObjectId; number: string; title: string; assignee: string; deadline: string }[] = [];
  await withTransaction(async (session: ClientSession | undefined) => {
    for (const a of input.assignments) {
      const d = byId.get(a.deliverableId);
      const taskId = new Types.ObjectId();
      // Claim the deliverable first: only one request can ever win it, so a double click can't make two tasks.
      const claim = await ProjectDepartment.updateOne(
        { _id: row._id, "workPlan.status": "APPROVED", "workPlan.deliverables": { $elemMatch: { _id: d._id, task: null } } },
        { $set: { "workPlan.deliverables.$.task": taskId, "workPlan.deliverables.$.assignee": oid(a.assignee), "workPlan.deliverables.$.deadline": toEnd(a.deadline) } },
        { session }
      );
      if (!claim.matchedCount) throw conflict(`"${d.quantity} × ${d.type}" was assigned in the meantime. Reload and try again.`);
      const title = `${dept.name}: ${d.quantity} × ${d.type} · ${project.name}`.slice(0, 200);
      const description = [plan.description, `Work plan: ${plan.title}`, d.specifications && `Specifications: ${d.specifications}`, plan.instructions, a.instructions].filter(Boolean).join("\n\n").slice(0, 10000);
      const number = await generateTaskNumber();
      await Task.create([{
        _id: taskId, taskNumber: number, title, description, project: project._id, department: dept._id, status: "TODO",
        priority: a.priority ?? plan.priority ?? "MEDIUM", owner: oid(a.assignee), assignedBy: oid(user.id),
        startDate: plan.startDate ?? null, dueDate: toEnd(a.deadline), workApproval: { status: "NOT_REQUIRED" },
        approvalRequired: true, approvalMode: "DEPARTMENT", createdBy: oid(user.id),
        checklist: [`Deliver ${d.quantity} × ${d.type}`, ...a.checklist].map((text) => ({ text })),
      }], { session });
      await ProjectMember.updateOne(
        { project: project._id, user: oid(a.assignee) },
        { $set: { projectRole: "MEMBER", isActive: true, leftAt: null, department: dept._id }, $setOnInsert: { joinedAt: new Date(), addedBy: oid(user.id) } },
        { upsert: true, session }
      );
      created.push({ id: taskId, number, title, assignee: a.assignee, deadline: a.deadline });
    }
    await ProjectDepartment.updateOne({ _id: row._id }, { $push: { events: ev(user.id, "plan_distributed", created.map((c) => c.number).join(", ")) } }, { session });
  });

  for (const c of created) {
    await TaskActivity.create({ task: c.id, project: project._id, actor: oid(user.id), action: "CREATED", message: `Created ${c.number} from the ${dept.name} work plan` });
    await notify({ recipients: [c.assignee], actorId: user.id, type: "TASK", actionable: true, link: `/tasks/${c.id}`, entityType: "Task", entityId: c.id, title: "New task assigned to you", message: `${c.number} · ${c.title}. Due ${c.deadline}.` });
  }
  await notify({ recipients: [who.headId], actorId: user.id, type: "PROJECT", actionable: false, link, entityType: "Project", entityId: project._id, title: `${created.length} deliverable(s) assigned for ${project.name}`, message: created.map((c) => `${c.number} → ${personOf(c.assignee)?.name}`).join(", ") });
  await refreshProjectProgress(project._id);
  await recordAudit({ actorId: user.id, action: "project.work_plan_distribute", entityType: "Project", entityId: project._id, summary: `${user.name} assigned ${created.length} ${dept.name} deliverable(s) on ${project.code}: ${created.map((c) => c.number).join(", ")}` });
  return { tasks: created.map((c) => ({ id: String(c.id), taskNumber: c.number })) };
}

/**
 * Called after a task is verified (completed). Tells the Project Manager and head when a department's last
 * deliverable is verified, once.
 */
export async function onTaskCompleted(taskId: any, actorId: string): Promise<void> {
  try {
    const row: any = await ProjectDepartment.findOne({ "workPlan.deliverables.task": taskId }).populate("department", "name").populate("workPlan.deliverables.task", "status").lean();
    if (!row) return;
    const ds: any[] = row.workPlan?.deliverables ?? [];
    if (!ds.length || !ds.every((d) => d.task?.status === "COMPLETED") || row.workPlan?.completedNotified) return;
    const claim = await ProjectDepartment.updateOne({ _id: row._id, "workPlan.completedNotified": { $ne: true } }, { $set: { "workPlan.completedNotified": true }, $push: { events: ev(actorId, "plan_completed") } });
    if (!claim.matchedCount) return;
    const project: any = await Project.findById(row.project).select("name manager code").lean();
    if (!project) return;
    await notify({ recipients: [...(await projectManagerIds(project)), row.head ?? (await Department.findById(row.department._id).select("head").lean() as any)?.head], actorId, type: "PROJECT", actionable: false, link: `/projects/${project._id}`, entityType: "Project", entityId: project._id, title: `${row.department.name} work completed`, message: `Every ${row.department.name} deliverable on ${project.name} is verified.` });
  } catch (err) {
    console.error("[work-plan] completion hook failed", err);
  }
}
