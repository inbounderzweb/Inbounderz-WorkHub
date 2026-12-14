import "server-only";
import type { ClientSession } from "mongoose";
import type { CurrentUser } from "@/lib/auth/current-user";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { withTransaction } from "@/lib/transaction";
import { hasPermission } from "@/lib/permissions";
import { departmentActionError, departmentTaskStatus, type DepartmentAction } from "@/lib/handover";
import type { DepartmentActionInput } from "@/lib/validations/handover";
import type { TaskStatus } from "@/lib/constants";
import { ClientDepartment, Department, PMAssignment, Project, ProjectDepartment, ProjectMember, ProjectService, Task, TaskActivity, User } from "@/models";
import type { PendingVerificationDTO, ProjectDepartmentDTO } from "@/types/dto";
import { accessContext, canViewProject } from "./access";
import { iso, toUserRef, USER_REF_FIELDS } from "./mappers";
import { refreshProjectProgress } from "./progress.service";
import { oid } from "./scope";
import { deliveryFor, servicesForDepartment } from "./service-type.service";
import { departmentOwnership, isWorkflowAction, performWorkflowAction, planDisplayStatus, projectRoles } from "./work-plan.service";
import { generateTaskNumber } from "./task.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

const toDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const toEnd = (s: string | null | undefined) => (s ? new Date(`${s}T23:59:59.000Z`) : null);
const ev = (actor: string, action: string, note = "") => ({ at: new Date(), actor: oid(actor), action, note });

/** The Project Manager who owns the project, or a Super Admin. Nobody else verifies, assigns or creates tasks. */
export function canManageRequest(user: CurrentUser, project: { manager?: unknown }): boolean {
  if (user.role === "SUPER_ADMIN") return true;
  return user.role === "PROJECT_MANAGER" && String((project.manager as any)?._id ?? project.manager ?? "") === user.id;
}

/* ------------------------------------------------------------------ */
/* Create + announce (Sales)                                           */
/* ------------------------------------------------------------------ */

export type DepartmentRequestInput = { department: string; requirements: string };

/** Checks the departments Sales named: they must exist, be active and be listed once. */
export async function validateRequestedDepartments(items: DepartmentRequestInput[]): Promise<void> {
  if (!items.length) return;
  const ids = items.map((i) => i.department);
  if (new Set(ids).size !== ids.length) throw unprocessable("A department was selected twice", { departments: "Duplicate department" });
  const rows: any[] = await Department.find({ _id: { $in: ids.map(oid) } }).select("name status").lean();
  if (rows.length !== ids.length) throw unprocessable("A selected department was not found", { departments: "Department not found" });
  const inactive = rows.find((d) => d.status !== "ACTIVE");
  if (inactive) throw unprocessable(`${inactive.name} is not active`, { departments: `${inactive.name} is not active` });
}

/** Stores the department requests. Creates no tasks and assigns nobody. */
export async function createDepartmentRequests(user: CurrentUser, projectId: any, items: DepartmentRequestInput[], session?: ClientSession, clientId?: any) {
  if (!items.length) return;
  // Heads already chosen on the client carry over to the project.
  const heads: any[] = clientId ? await ClientDepartment.find({ client: clientId, head: { $ne: null }, department: { $in: items.map((i) => oid(i.department)) } }).lean() : [];
  const headOf = (d: string) => heads.find((h) => String(h.department) === d)?.head ?? null;
  await ProjectDepartment.create(
    items.map((i) => ({ project: projectId, department: oid(i.department), requirements: i.requirements, requestedBy: oid(user.id), head: headOf(i.department), headAssignedBy: headOf(i.department) ? oid(user.id) : null, events: [ev(user.id, "requested", i.requirements.slice(0, 300))] })),
    { session, ordered: true }
  );
  for (const h of heads) {
    await ProjectMember.updateOne({ project: projectId, user: h.head }, { $set: { projectRole: "LEAD", isActive: true, leftAt: null, department: h.department }, $setOnInsert: { joinedAt: new Date(), addedBy: oid(user.id) } }, { upsert: true, session });
  }
}

/**
 * Informational heads-up to every department named on a submitted request: its head and team leaders.
 * It is deliberately not actionable: no task exists until the Project Manager assigns the department.
 */
export async function announceRequestedDepartments(user: CurrentUser, project: any, clientName: string) {
  const rows: any[] = await ProjectDepartment.find({ project: project._id }).populate("department", "name head teamLeaders").lean();
  const services: any[] = await ProjectService.find({ project: project._id }).select("serviceType confirmedScope").lean();
  const delivery = await deliveryFor(services.map((x) => x.serviceType));
  for (const r of rows) {
    const d = r.department;
    if (!d) continue;
    const mine = servicesForDepartment(delivery, services, String(d._id));
    await notify({
      recipients: [d.head, ...(d.teamLeaders ?? [])], actorId: user.id, type: "PROJECT", actionable: false,
      link: `/projects/${project._id}`, entityType: "Project", entityId: project._id,
      title: `New project may need ${d.name}`,
      message: `${clientName} · ${project.name} (${project.code}). Requested: ${String(r.requirements).slice(0, 160)}.${mine ? ` Your services: ${mine}` : ""} For your information: no task is created and nobody needs to start until the Project Manager assigns your department.`.slice(0, 1000),
    });
  }
  await announceMissingHeads(user, project);
}

/** Tells the nominated Project Manager which requested departments still have no Department Head. */
export async function announceMissingHeads(user: CurrentUser, project: any) {
  const missing = (await departmentOwnership(project._id)).filter((o) => !o.ok);
  if (!missing.length) return;
  const current: any = await PMAssignment.findOne({ project: project._id, isCurrent: true }).select("primaryPm").lean();
  await notify({ recipients: [current?.primaryPm], actorId: user.id, type: "PROJECT", actionable: true, link: `/projects/${project._id}`, entityType: "Project", entityId: project._id, title: "Department Head missing", message: `${project.name} (${project.code}): ${missing.map((m) => m.department).join(", ")} ${missing.length === 1 ? "has" : "have"} no active Department Head. Assign one before approving.` });
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

/** Departments of a project the viewer can already see. Quotations are for the money-viewers only. */
export async function loadDepartments(user: CurrentUser, project: any, money: boolean): Promise<ProjectDepartmentDTO[]> {
  const rows: any[] = await ProjectDepartment.find({ project: project._id })
    .sort({ createdAt: 1 })
    .populate("department", "name color head")
    .populate("head", `${USER_REF_FIELDS} status`)
    .populate("assignment.assignees", USER_REF_FIELDS)
    .populate("review.by", USER_REF_FIELDS)
    .populate("events.actor", USER_REF_FIELDS)
    .populate("workPlan.deliverables.assignee", USER_REF_FIELDS)
    .populate("workPlan.deliverables.task", "taskNumber title status")
    .populate("workPlan.submittedBy", USER_REF_FIELDS)
    .populate("task", "taskNumber title status")
    .lean();
  const fallbackIds = rows.filter((r) => !r.head && r.department?.head).map((r) => r.department.head);
  const fallback: any[] = fallbackIds.length ? await User.find({ _id: { $in: fallbackIds } }).select(`${USER_REF_FIELDS} status`).lean() : [];
  const live = !project.isArchived && !["CANCELLED", "COMPLETED"].includes(project.status);
  const accepted = !["DRAFT", "HANDOVER_PENDING"].includes(project.status);
  const manageOnly = canManageRequest(user, project) && !project.isArchived;
  return Promise.all(rows.map(async (r) => {
    const assigned = r.assignment?.status === "ASSIGNED";
    const state = { review: r.review?.status ?? "PENDING", assigned };
    const can = (a: DepartmentAction) => manageOnly && !departmentActionError(a, project.status, state);
    const who = await projectRoles(user, project, r);
    const headUser = r.head ?? fallback.find((u) => String(u._id) === String(r.department?.head)) ?? null;
    const wp = r.workPlan?.status ? r.workPlan : null;
    const open = live && r.review?.status !== "REJECTED";
    const editor = open && accepted && (who.isHead || who.manage);
    const ds: any[] = wp?.deliverables ?? [];
    return {
      id: String(r._id),
      department: { id: String(r.department?._id ?? ""), name: r.department?.name ?? "Department", color: r.department?.color ?? "#16a34a" },
      requirements: r.requirements,
      review: { status: state.review, note: r.review?.note ?? "", by: toUserRef(r.review?.by), at: iso(r.review?.at) },
      assigned,
      assignees: (r.assignment?.assignees ?? []).map(toUserRef).filter(Boolean),
      instructions: r.assignment?.instructions ?? "",
      deliverables: (r.assignment?.deliverables ?? []).map((d: any) => ({ type: d.type, quantity: d.quantity, specifications: d.specifications ?? "" })),
      startDate: iso(r.assignment?.startDate),
      deadline: iso(r.assignment?.deadline),
      quotation: money && (r.quotation?.amount !== null && r.quotation?.amount !== undefined || r.quotation?.note) ? { amount: r.quotation?.amount ?? null, currency: r.quotation?.currency, note: r.quotation?.note ?? "" } : null,
      task: r.task?._id ? { id: String(r.task._id), taskNumber: r.task.taskNumber, title: r.task.title } : null,
      taskStatus: departmentTaskStatus((r.task?.status as TaskStatus | undefined) ?? null),
      history: (r.events ?? []).map((e: any) => ({ at: iso(e.at)!, actor: toUserRef(e.actor), action: e.action, note: e.note ?? "" })),
      head: headUser ? { user: toUserRef(headUser)!, active: headUser.status === "ACTIVE", source: r.head ? "PROJECT" : "DEPARTMENT" } : null,
      workPlan: wp ? {
        status: planDisplayStatus(wp)!, title: wp.title ?? "", description: wp.description ?? "", priority: wp.priority ?? "MEDIUM",
        startDate: iso(wp.startDate), endDate: iso(wp.endDate), instructions: wp.instructions ?? "", checklist: wp.checklist ?? [],
        deliverables: ds.map((d) => ({ id: String(d._id), type: d.type, quantity: d.quantity, specifications: d.specifications ?? "", assignee: toUserRef(d.assignee), deadline: iso(d.deadline), task: d.task?._id ? { id: String(d.task._id), taskNumber: d.task.taskNumber, status: d.task.status } : null })),
        note: wp.note ?? "", delegated: !!wp.delegated, submittedBy: toUserRef(wp.submittedBy),
      } : null,
      can: {
        approve: can("approve"), reject: can("reject"), assign: can("assign") && !wp,
        assignHead: live && r.review?.status !== "REJECTED" && project.status !== "DRAFT" && (who.manage || who.pendingPm),
        planEdit: editor && (!wp || wp.status === "DRAFT"),
        planSubmit: editor && wp?.status === "DRAFT" && ds.length > 0,
        planApprove: open && accepted && who.manage && wp?.status === "PENDING_PM_APPROVAL",
        planDistribute: open && wp?.status === "APPROVED" && ds.some((d) => !d.task) && (who.manage || (who.isHead && !!wp.delegated)),
      },
    } as ProjectDepartmentDTO;
  }));
}

/** Requests waiting for the signed-in Project Manager (all of them for a Super Admin). */
export async function listPendingVerification(user: CurrentUser): Promise<PendingVerificationDTO[]> {
  if (user.role !== "PROJECT_MANAGER" && user.role !== "SUPER_ADMIN") return [];
  const filter: any = { isCurrent: true, status: "PENDING", ...(user.role === "PROJECT_MANAGER" ? { primaryPm: oid(user.id) } : {}) };
  const rows: any[] = await PMAssignment.find(filter).sort({ submittedAt: 1 }).limit(50).populate("project", "code name client").populate("nominatedBy", USER_REF_FIELDS).lean();
  const ids = rows.map((r) => r.project?._id).filter(Boolean);
  const depts: any[] = await ProjectDepartment.find({ project: { $in: ids } }).populate("department", "name").lean();
  const byProject = new Map<string, string[]>();
  for (const d of depts) byProject.set(String(d.project), [...(byProject.get(String(d.project)) ?? []), d.department?.name].filter(Boolean));
  return rows.filter((r) => r.project).map((r) => ({
    projectId: String(r.project._id), code: r.project.code, name: r.project.name, client: r.project.client ?? "",
    submittedAt: iso(r.submittedAt), submittedBy: toUserRef(r.nominatedBy), departments: byProject.get(String(r.project._id)) ?? [],
  }));
}

/* ------------------------------------------------------------------ */
/* Actions (Project Manager)                                           */
/* ------------------------------------------------------------------ */

async function load(user: CurrentUser, projectId: string, rowId: string) {
  if (!hasPermission(user, "project:read")) throw forbidden();
  const project: any = await Project.findById(projectId).lean();
  if (!project || !canViewProject(await accessContext(user), project)) throw notFound("Project not found");
  if (!canManageRequest(user, project)) throw forbidden("Only the Project Manager who accepted this request can verify or assign its departments");
  if (project.isArchived) throw conflict("Unarchive this project before changing it");
  const row: any = await ProjectDepartment.findOne({ _id: oid(rowId), project: project._id }).populate("department", "name head teamLeaders status").lean();
  if (!row) throw notFound("Department request not found");
  return { project, row };
}

export async function performDepartmentAction(user: CurrentUser, projectId: string, rowId: string, input: DepartmentActionInput) {
  if (isWorkflowAction(input)) return performWorkflowAction(user, projectId, rowId, input);
  const { project, row } = await load(user, projectId, rowId);
  const state = { review: row.review?.status ?? "PENDING", assigned: row.assignment?.status === "ASSIGNED" };
  const blocked = departmentActionError(input.action, project.status, state);
  if (blocked) throw conflict(blocked);
  const dept = row.department;
  const link = `/projects/${project._id}`;

  if (input.action === "approve" || input.action === "reject") {
    const status = input.action === "approve" ? "APPROVED" : "REJECTED";
    const note = input.action === "reject" ? input.reason : input.note ?? "";
    const res = await ProjectDepartment.updateOne(
      { _id: row._id, "assignment.status": "NOT_ASSIGNED" },
      { $set: { "review.status": status, "review.note": note, "review.by": oid(user.id), "review.at": new Date() }, $push: { events: ev(user.id, status === "APPROVED" ? "approved" : "rejected", note) } }
    );
    if (!res.matchedCount) throw conflict("This department was assigned in the meantime. Reload and try again.");
    await recordAudit({ actorId: user.id, action: `project.department_${input.action}`, entityType: "Project", entityId: project._id, summary: `${user.name} ${status === "APPROVED" ? "approved" : "rejected"} ${dept?.name} for ${project.code}${note ? `: ${note.slice(0, 200)}` : ""}` });
    if (status === "REJECTED") {
      await notify({ recipients: [dept?.head, ...(dept?.teamLeaders ?? [])], actorId: user.id, type: "PROJECT", actionable: false, link, entityType: "Project", entityId: project._id, title: `${dept?.name} is not needed for ${project.name}`, message: `The Project Manager decided this project doesn't need your department. ${note.slice(0, 200)}` });
    }
    return { status };
  }

  return assign(user, project, row, input);
}

async function assign(user: CurrentUser, project: any, row: any, input: Extract<DepartmentActionInput, { action: "assign" }>) {
  const dept = row.department;
  const ids = [...new Set(input.assignees)];
  // Responsible people must be active members of this very department.
  const people: any[] = await User.find({ _id: { $in: ids.map(oid) } }).select("name status department").lean();
  if (people.length !== ids.length) throw unprocessable("A selected team member was not found", { assignees: "Team member not found" });
  for (const p of people) {
    if (p.status !== "ACTIVE") throw unprocessable(`${p.name} is inactive`, { assignees: `${p.name} is inactive` });
    if (String(p.department ?? "") !== String(dept._id)) throw unprocessable(`${p.name} is not in ${dept.name}`, { assignees: `${p.name} is not in ${dept.name}` });
  }
  const owner = ids[0];
  const collaborators = ids.slice(1);
  const start = toDate(input.startDate);
  const deadline = toEnd(input.deadline);
  const description = [
    input.instructions,
    input.deliverables.length ? `Deliverables:\n${input.deliverables.map((d) => `- ${d.quantity} × ${d.type}${d.specifications ? ` (${d.specifications})` : ""}`).join("\n")}` : "",
    `Requested by Sales: ${row.requirements}`,
  ].filter(Boolean).join("\n\n").slice(0, 10000);

  let taskDoc: any;
  await withTransaction(async (session: ClientSession | undefined) => {
    // Claim the row first. Only an approved, not-yet-assigned row can win, so two clicks can never make two tasks.
    const claimed = await ProjectDepartment.findOneAndUpdate(
      { _id: row._id, "review.status": "APPROVED", "assignment.status": "NOT_ASSIGNED", task: null, "workPlan.status": null },
      {
        $set: {
          "assignment.status": "ASSIGNED", "assignment.assignees": ids.map(oid), "assignment.instructions": input.instructions, "assignment.deliverables": input.deliverables,
          "assignment.startDate": start, "assignment.deadline": deadline, "assignment.by": oid(user.id), "assignment.at": new Date(),
          quotation: { amount: input.quotation.amount ?? null, currency: input.quotation.currency, note: input.quotation.note ?? "" },
        },
        $push: { events: ev(user.id, "assigned", `${people.map((p) => p.name).join(", ")} · ${input.startDate} → ${input.deadline}`) },
      },
      { session, returnDocument: "after" }
    );
    if (!claimed) throw conflict("This department was already assigned or is no longer approved. Reload and try again.");
    const [task] = await Task.create([{
      taskNumber: await generateTaskNumber(),
      title: `${dept.name}: ${project.name}`.slice(0, 200),
      description,
      project: project._id,
      department: dept._id,
      status: "TODO",
      priority: project.priority ?? "MEDIUM",
      owner: oid(owner),
      assignedBy: oid(user.id),
      collaborators: collaborators.map(oid),
      startDate: start,
      dueDate: deadline,
      workApproval: { status: "NOT_REQUIRED" },
      approvalMode: project.approvalMode ?? "DEPARTMENT",
      createdBy: oid(user.id),
    }], { session });
    taskDoc = task;
    await ProjectDepartment.updateOne({ _id: row._id }, { $set: { task: task._id } }, { session });
    for (const p of people) {
      await ProjectMember.updateOne(
        { project: project._id, user: p._id },
        { $set: { projectRole: "MEMBER", isActive: true, leftAt: null, department: dept._id }, $setOnInsert: { joinedAt: new Date(), addedBy: oid(user.id) } },
        { upsert: true, session }
      );
    }
    await Project.updateOne({ _id: project._id }, { $addToSet: { departments: dept._id } }, { session });
  });

  await TaskActivity.create({ task: taskDoc._id, project: project._id, actor: oid(user.id), action: "CREATED", message: `Created ${taskDoc.taskNumber} for ${dept.name} from the project request` });
  await TaskActivity.create({ task: taskDoc._id, project: project._id, actor: oid(user.id), action: "ASSIGNED", message: `Assigned to ${people[0].name}`, to: people[0].name });
  await refreshProjectProgress(project._id);
  await recordAudit({ actorId: user.id, action: "project.department_assign", entityType: "Project", entityId: project._id, summary: `${user.name} assigned ${dept.name} on ${project.code} to ${people.map((p) => p.name).join(", ")} (${taskDoc.taskNumber}), ${input.startDate} → ${input.deadline}` });

  // Actionable: the people who now have work. Informational: the rest of the department.
  await notify({ recipients: ids, actorId: user.id, type: "TASK", actionable: true, link: `/tasks/${taskDoc._id}`, entityType: "Task", entityId: taskDoc._id, title: "New task assigned to you", message: `${taskDoc.taskNumber} · ${taskDoc.title}. Starts ${input.startDate}, due ${input.deadline}. ${input.instructions.slice(0, 160)}` });
  await notify({ recipients: [dept.head, ...(dept.teamLeaders ?? [])], actorId: user.id, type: "PROJECT", actionable: false, link: `/projects/${project._id}`, entityType: "Project", entityId: project._id, title: `${dept.name} was assigned to ${project.name}`, message: `${people.map((p) => p.name).join(", ")} will do the work (${taskDoc.taskNumber}), due ${input.deadline}.` });
  return { taskId: String(taskDoc._id), taskNumber: taskDoc.taskNumber };
}
