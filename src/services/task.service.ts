import "server-only";
import { getRoleByKey } from "@/lib/roles";
import type { Types } from "mongoose";
import type { z } from "zod";
import { utcDayRange } from "@/lib/dates";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ApiError, conflict, escapeRegex, forbidden, notFound, paginate, unprocessable } from "@/lib/api";
import { notify } from "@/lib/notify";
import { hasPermission } from "@/lib/permissions";
import {
  APPROVAL_MODE_LABELS,
  CLOSED_TASK_STATUSES,
  DEPENDENCY_GATED_STATUSES,
  REVIEW_OVERDUE_HOURS,
  TASK_PRIORITIES,
  humanize,
  serviceLabel,
  type ApprovalMode,
  type TaskPriority,
  type TaskStatus,
  type WorkApprovalStatus,
} from "@/lib/constants";
import { allowedTransitions, reviewAvailable, type WorkflowContext } from "@/lib/task-workflow";
import { periodLabel } from "@/lib/recurring";
import type {
  assignTaskSchema,
  createTaskSchema,
  taskListQuerySchema,
  updateTaskSchema,
  workApprovalSchema,
} from "@/lib/validations/task";
import { Department, Milestone, nextSequence, Project, ProjectDepartment, ProjectMember, Task, TaskActivity, TaskComment, User } from "@/models";
import type { TASK_ACTIVITY_ACTIONS } from "@/models/TaskActivity";

type ActivityAction = (typeof TASK_ACTIVITY_ACTIONS)[number];
import type { Paginated, TaskDetailDTO, TaskListItemDTO, TaskRefDTO, TaskReviewRowDTO } from "@/types/dto";
import type { reviewQueueQuerySchema } from "@/lib/validations/ticket";
type ReviewQueueQuery = z.output<typeof reviewQueueQuerySchema>;
import {
  accessContext,
  canManageTask,
  canManageProject,
  canReviewTask,
  canViewProject,
  canViewTask,
  isCollaborator,
  isOwner,
  taskCreationDepartments,
  taskReviewFilter,
  taskVisibilityFilter,
  type AccessContext,
} from "./access";
import { listAttachments } from "./attachment.service";
import { DEPT_REF_FIELDS, iso, isOverdue, toDepartmentRef, toUserRef, USER_REF_FIELDS } from "./mappers";
import { refreshProjectProgress } from "./progress.service";
import type { EditTimeEntryInput } from "@/lib/validations/time-entry";
import { addTimeEntry, applyTimeEdit, findTimeEntry, toTimeLogDTO, HIDE_TIME_EDITS } from "./time-entry";
import { stageForTask, stageName, stagesOfProject } from "./stage-core";
import { markSeen } from "./seen.service";
import { oid, type Filter } from "./scope";
import { unseenTasks } from "./nav-counts.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

type CreateInput = z.output<typeof createTaskSchema>;
type UpdateInput = z.output<typeof updateTaskSchema>;
type ListQuery = z.output<typeof taskListQuerySchema>;

const toDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const toDueDate = (s: string | null | undefined) => (s ? new Date(`${s}T23:59:59.000Z`) : null);
/** Id as string, whether the value is an ObjectId, a string or a populated document. */
const s = (v: unknown): string =>
  !v ? "" : typeof v === "object" && "_id" in (v as object) ? String((v as { _id: unknown })._id) : String(v);
const uniq = (ids: string[]) => [...new Set(ids)];

/** Statuses in which the owner may start the work timer. */
const TIMER_STATUSES = ["BACKLOG", "TODO", "ON_HOLD", "IN_PROGRESS", "CHANGES_REQUESTED"];

/* ------------------------------------------------------------------ */
/* Loading & permission helpers                                        */
/* ------------------------------------------------------------------ */

type TaskDoc = NonNullable<Awaited<ReturnType<typeof Task.findById>>>;

async function loadTaskForUser(user: CurrentUser, id: string) {
  if (!hasPermission(user, "task:read")) throw forbidden();
  const ctx = await accessContext(user);
  const task = await Task.findById(id);
  if (!task || !canViewTask(ctx, task)) throw notFound("Task not found");
  const project = task.project ? await Project.findById(task.project).select("name code manager departments isArchived status approvalMode").lean() : null;
  return { ctx, task, project };
}

/** Owner/collaborator rights only count while the person is still on the project team. */
function roles(ctx: AccessContext, task: TaskDoc | any) {
  // A department head who owns a task in their own department counts as on the project
  // (they are the fallback owner when nobody from that department is allocated).
  const activeOnProject =
    !task.project || ctx.memberOf.has(s(task.project)) || ctx.managed.has(s(task.project)) || (!!task.department && ctx.headed.has(s(task.department)));
  const manage = canManageTask(ctx, task);
  return {
    manage,
    /** Project manager / admin / department lead, or the person who created the task. */
    reassign: manage || (!!task.createdBy && s(task.createdBy._id ?? task.createdBy) === ctx.user.id),
    owner: isOwner(ctx, task) && activeOnProject,
    collaborator: isCollaborator(ctx, task) && activeOnProject,
    review: canReviewTask(ctx, task),
  };
}

function assertWritable(project: { isArchived?: boolean | null } | null) {
  if (project?.isArchived) throw unprocessable("This project is archived. Its tasks are read-only.");
}

function workflowContext(task: any, r: ReturnType<typeof roles>): WorkflowContext {
  const waiting = workApprovalPending(task);
  return {
    status: task.status as TaskStatus,
    approvalRequired: task.approvalRequired !== false,
    isOwner: r.owner && !waiting,
    canManage: r.manage && !waiting,
    canReview: r.review && !waiting,
  };
}

function workApprovalPending(task: any): boolean {
  return ["PENDING", "CHANGES_REQUESTED"].includes(task.workApproval?.status);
}

function assertWorkApproved(task: any) {
  if (workApprovalPending(task)) throw unprocessable("The Project Manager must approve this work request before work starts.");
}

async function projectManagersFor(projectId: Types.ObjectId | string): Promise<string[]> {
  const [project, members] = await Promise.all([
    Project.findById(projectId).select("manager").lean(),
    ProjectMember.find({ project: projectId, projectRole: "MANAGER", isActive: true }).select("user").lean(),
  ]);
  return uniq([s(project?.manager), ...members.map((m) => s(m.user))].filter(Boolean));
}

async function notifyWorkRequest(task: any, actorId: string) {
  await notify({ recipients: await projectManagersFor(task.project), actorId, type: "REVIEW",
    title: "Project work request awaiting approval", message: `${task.taskNumber} · ${task.title}`,
    link: `/tasks/${task._id}`, entityType: "Task", entityId: task._id });
}

async function unresolvedDependencies(depIds: Types.ObjectId[]): Promise<TaskRefDTO[]> {
  if (!depIds?.length) return [];
  const deps = await Task.find({ _id: { $in: depIds }, status: { $nin: CLOSED_TASK_STATUSES } })
    .select("taskNumber title status")
    .lean();
  return deps.map((d) => ({ id: d._id.toString(), taskNumber: d.taskNumber, title: d.title, status: d.status as TaskStatus }));
}

/** Validates that a user is an active member of the project (optionally in a department). */
async function assertProjectMember(projectId: Types.ObjectId, userId: string, department: string | null, label: string) {
  const filter: Filter = { project: projectId, user: oid(userId), isActive: true };
  if (department) filter.department = oid(department);
  const [member, user] = await Promise.all([
    ProjectMember.findOne(filter).select("_id").lean(),
    User.findById(userId).select("name status").lean(),
  ]);
  if (!user) throw unprocessable(`${label} not found`);
  // Department head fallback: allowed as owner when the department has no allocated members.
  let isFallbackHead = false;
  if (!member && department) {
    const dept = await Department.findById(department).select("head").lean();
    if (dept?.head?.toString() === userId) {
      const anyMember = await ProjectMember.exists({ project: projectId, department: oid(department), isActive: true });
      isFallbackHead = !anyMember;
    }
  }
  if (!member && !isFallbackHead) {
    throw unprocessable(
      department
        ? `${user.name} is not allocated to this project under the selected department`
        : `${user.name} is not an active member of this project team`,
      { [label === "Owner" ? "owner" : "collaborators"]: "Not an eligible project member" }
    );
  }
  if (user.status !== "ACTIVE") throw unprocessable(`${user.name} is inactive`);
  return user;
}

/**
 * Owner rule: an active person who is on the project under this department, or who belongs to the
 * department (or heads it). People not yet on the project are allocated to it automatically.
 */
export async function resolveOwner(projectId: Types.ObjectId, userId: string, department: string, actorId: string) {
  const [user, dept, membership] = await Promise.all([
    User.findById(userId).select("name status department").lean(),
    Department.findById(department).select("head").lean(),
    ProjectMember.findOne({ project: projectId, user: oid(userId) }).select("isActive department").lean(),
  ]);
  if (!user) throw unprocessable("Owner not found", { owner: "Owner not found" });
  if (user.status !== "ACTIVE") throw unprocessable(`${user.name} is inactive`, { owner: "Inactive employee" });
  const inDept = s(user.department) === department || s(dept?.head) === userId;
  const onProjectInDept = !!membership?.isActive && s(membership.department) === department;
  if (!inDept && !onProjectInDept) {
    throw unprocessable(`${user.name} doesn't belong to the selected department`, { owner: "Not in this department" });
  }
  if (!membership) {
    await ProjectMember.create({ project: projectId, user: oid(userId), department: oid(department), projectRole: "MEMBER", addedBy: oid(actorId) });
  } else if (!membership.isActive) {
    await ProjectMember.updateOne({ _id: membership._id }, { $set: { isActive: true, leftAt: null, department: oid(department) } });
  }
  return user;
}

/**
 * Collaborator rule: anyone already on the project team. When the person adding them assigns work for
 * the task's department (`staffDepartment`), that department's own people can be added too and are
 * allocated to the project, the same way an owner is.
 */
async function resolveCollaborator(projectId: Types.ObjectId, userId: string, staffDepartment: string | null, actorId: string) {
  if (staffDepartment && !(await ProjectMember.exists({ project: projectId, user: oid(userId), isActive: true }))) {
    const [user, dept] = await Promise.all([
      User.findById(userId).select("status department").lean(),
      Department.findById(staffDepartment).select("head").lean(),
    ]);
    if (user?.status === "ACTIVE" && (s(user.department) === staffDepartment || s(dept?.head) === userId)) {
      await resolveOwner(projectId, userId, staffDepartment, actorId);
      return;
    }
  }
  await assertProjectMember(projectId, userId, null, "Collaborator");
}

async function validateDependencies(projectId: Types.ObjectId, deps: string[], selfId?: string) {
  if (!deps.length) return;
  if (selfId && deps.includes(selfId)) throw unprocessable("A task can't depend on itself", { dependencies: "Invalid dependency" });
  const rows = await Task.find({ _id: { $in: deps.map(oid) } }).select("project").lean();
  if (rows.length !== deps.length) throw unprocessable("A dependency was not found", { dependencies: "Task not found" });
  if (rows.some((r) => s(r.project) !== s(projectId))) {
    throw unprocessable("Dependencies must be tasks in the same project", { dependencies: "Different project" });
  }
  if (selfId) {
    // Walk the dependency graph from the new dependencies; reaching selfId means a cycle.
    const seen = new Set<string>();
    let frontier = deps;
    for (let depth = 0; frontier.length && depth < 50; depth++) {
      if (frontier.includes(selfId)) throw unprocessable("This would create a circular dependency", { dependencies: "Circular dependency" });
      frontier.forEach((f) => seen.add(f));
      const next = await Task.find({ _id: { $in: frontier.map(oid) } }).select("dependencies").lean();
      frontier = uniq(next.flatMap((n) => (n.dependencies ?? []).map(String))).filter((x) => !seen.has(x));
    }
  }
}

async function validateMilestone(projectId: Types.ObjectId, milestone: string | null | undefined) {
  if (!milestone) return;
  if (!(await Milestone.exists({ _id: oid(milestone), project: projectId }))) {
    throw unprocessable("Milestone not found in this project", { milestone: "Milestone not found" });
  }
}

export async function generateTaskNumber(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const n = `TSK-${String(await nextSequence("taskNumber")).padStart(5, "0")}`;
    if (!(await Task.exists({ taskNumber: n }))) return n;
  }
  throw new ApiError(500, "Could not generate a task number");
}

async function activity(task: { _id: Types.ObjectId; project?: Types.ObjectId | null }, actor: string, action: ActivityAction, message: string, from: unknown = null, to: unknown = null) {
  await TaskActivity.create({ task: task._id, project: task.project ?? null, actor: oid(actor), action, message, from, to });
}

/** People who should review a task, per its approval mode. */
/** The project-level Department Head for the task's department, when the Project Manager named one. */
async function projectHeadFor(task: any): Promise<string[]> {
  if (!task.project || !task.department) return [];
  const row: any = await ProjectDepartment.findOne({ project: task.project, department: task.department }).select("head").lean();
  return row?.head ? [s(row.head)] : [];
}

async function reviewersFor(task: any): Promise<string[]> {
  const project = task.project ? await Project.findById(task.project).select("manager").lean() : null;
  const managers = await ProjectMember.find({ project: task.project, projectRole: "MANAGER", isActive: true }).select("user").lean();
  const pm = uniq([s(project?.manager), ...managers.map((m) => s(m.user))].filter(Boolean));
  if (task.approvalMode === "PROJECT_MANAGER") return pm.filter((x) => x !== s(task.owner));
  const dept = task.department ? await Department.findById(task.department).select("head teamLeaders").lean() : null;
  const leads = uniq([s(dept?.head), ...(dept?.teamLeaders ?? []).map(String)].filter(Boolean)).filter((x) => x !== s(task.owner));
  return uniq([...(await projectHeadFor(task)), ...leads, ...pm]).filter((x) => x !== s(task.owner));
}

async function supervisorsFor(task: any): Promise<string[]> {
  const project = task.project ? await Project.findById(task.project).select("manager").lean() : null;
  const dept = task.department ? await Department.findById(task.department).select("head teamLeaders").lean() : null;
  return uniq([s(project?.manager), s(dept?.head), ...(await projectHeadFor(task)), ...(dept?.teamLeaders ?? []).map(String)].filter(Boolean));
}

/* ------------------------------------------------------------------ */
/* Mapping                                                             */
/* ------------------------------------------------------------------ */

function toListItem(t: any, ctx: AccessContext, extras: { subtasks: Map<string, number>; blockedByDeps: Set<string> }): TaskListItemDTO {
  const r = roles(ctx, t);
  let allowed = allowedTransitions(workflowContext(t, r));
  if (extras.blockedByDeps.has(t._id.toString())) allowed = allowed.filter((st) => !DEPENDENCY_GATED_STATUSES.includes(st));
  const checklist = t.checklist ?? [];
  return {
    workApprovalStatus: (t.workApproval?.status ?? "NOT_REQUIRED") as WorkApprovalStatus,
    recurring: t.recurringService && t.period ? { serviceId: s(t.recurringService), period: t.period, label: periodLabel(t.period) } : null,
    quickWork: t.quickWork ? { service: t.serviceType ? serviceLabel(t.serviceType) : null } : null,
    id: t._id.toString(),
    taskNumber: t.taskNumber,
    stage: t.stage ?? null,
    title: t.title,
    status: t.status as TaskStatus,
    priority: t.priority as TaskPriority,
    project: t.project && typeof t.project === "object" && "name" in t.project ? { id: t.project._id.toString(), name: t.project.name, code: t.project.code } : null,
    department: toDepartmentRef(t.department),
    owner: toUserRef(t.owner),
    assignedBy: toUserRef(t.assignedBy),
    startDate: iso(t.startDate),
    dueDate: iso(t.dueDate),
    isOverdue: isOverdue(t),
    isBlocked: !!t.blocker?.isBlocked,
    parentTask: t.parentTask && typeof t.parentTask === "object" && "taskNumber" in t.parentTask
      ? { id: t.parentTask._id.toString(), taskNumber: t.parentTask.taskNumber, title: t.parentTask.title }
      : null,
    subtaskCount: extras.subtasks.get(t._id.toString()) ?? 0,
    checklist: { total: checklist.length, done: checklist.filter((c: any) => c.done).length },
    approvalRequired: t.approvalRequired !== false,
    allowedStatuses: allowed,
    canReassign: r.reassign && !CLOSED_TASK_STATUSES.includes(t.status as TaskStatus),
    liveTimer: {
      running: !!t.timer?.running,
      startedAt: iso(t.timer?.startedAt),
      totalSeconds: t.timer?.totalSeconds ?? 0,
      serverNow: new Date().toISOString(),
      pauseNote: t.timer?.running ? "" : (t.timeLog ?? []).at(-1)?.pauseReason ?? "",
      canTrack: r.owner && !workApprovalPending(t) && (!!t.timer?.running || TIMER_STATUSES.includes(t.status)),
    },
    updatedAt: iso(t.updatedAt)!,
  };
}

const LIST_POPULATE = (q: any) =>
  q
    .populate("project", "name code isArchived")
    .populate("department", DEPT_REF_FIELDS)
    .populate("owner", USER_REF_FIELDS)
    .populate("assignedBy", USER_REF_FIELDS)
    .populate("parentTask", "taskNumber title")
    .lean();

async function listExtras(rows: any[]) {
  const ids = rows.map((r) => r._id);
  const [sub, depRows] = await Promise.all([
    Task.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { parentTask: { $in: ids } } }, { $group: { _id: "$parentTask", n: { $sum: 1 } } }]),
    Task.find({ _id: { $in: rows.flatMap((r) => r.dependencies ?? []) }, status: { $nin: CLOSED_TASK_STATUSES } }).select("_id").lean(),
  ]);
  const openDeps = new Set(depRows.map((d) => d._id.toString()));
  const blockedByDeps = new Set(rows.filter((r) => (r.dependencies ?? []).some((d: any) => openDeps.has(d.toString()))).map((r) => r._id.toString()));
  return { subtasks: new Map(sub.map((x) => [x._id.toString(), x.n])), blockedByDeps };
}

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

let lastTaskSweep = 0;
/**
 * "Due within 24 hours" reminder to the owner and the department's leads, once per task. There is no scheduler,
 * so it runs opportunistically (at most every 10 minutes) when tasks are listed.
 */
export async function sweepTaskDeadlines(): Promise<void> {
  if (Date.now() - lastTaskSweep < 10 * 60_000) return;
  lastTaskSweep = Date.now();
  try {
    const soon = await Task.find({ dueSoonNotified: { $ne: true }, status: { $nin: CLOSED_TASK_STATUSES }, owner: { $ne: null }, dueDate: { $gte: new Date(), $lte: new Date(Date.now() + 86_400_000) } }).limit(200).lean();
    for (const t of soon) {
      const claim = await Task.updateOne({ _id: t._id, dueSoonNotified: { $ne: true } }, { $set: { dueSoonNotified: true } });
      if (!claim.modifiedCount) continue;
      const dept: any = t.department ? await Department.findById(t.department).select("head").lean() : null;
      await notify({ recipients: [t.owner, dept?.head, ...(await projectHeadFor(t))], type: "TASK", actionable: true, title: "Task due within 24 hours", message: `${t.taskNumber} · ${t.title}`, link: `/tasks/${t._id}`, entityType: "Task", entityId: t._id });
    }
  } catch (err) {
    console.error("[tasks] deadline sweep failed", err);
  }
}

/* ------------------------------------------------------------------ */
/* Review queue                                                        */
/* ------------------------------------------------------------------ */

const IN_REVIEW: Filter = { status: "IN_REVIEW" };
const SENT_BACK: Filter = { status: "CHANGES_REQUESTED" };
const APPROVED: Filter = { status: "COMPLETED", approvedBy: { $ne: null } };

/**
 * Tasks submitted for review that the caller may decide: the Project Manager sees every task of their
 * projects, department heads and team leaders the tasks of their departments (unless the task needs the
 * Project Manager). Same rule as `canReviewTask`; nobody sees their own task here.
 */
export async function listTaskReviews(user: CurrentUser, query: ReviewQueueQuery): Promise<Paginated<TaskReviewRowDTO>> {
  const ctx = await accessContext(user);
  const and: Filter[] = [taskReviewFilter(ctx)];
  const overdueBefore = new Date(Date.now() - REVIEW_OVERDUE_HOURS * 3_600_000);
  if (query.filter === "pending") and.push(IN_REVIEW);
  else if (query.filter === "changes") and.push(SENT_BACK);
  else if (query.filter === "approved") and.push(APPROVED);
  else if (query.filter === "overdue") and.push({ ...IN_REVIEW, submittedAt: { $lt: overdueBefore } });
  else and.push({ $or: [IN_REVIEW, SENT_BACK, APPROVED] });
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), "i");
    and.push({ $or: [{ title: rx }, { taskNumber: rx }] });
  }
  const filter = { $and: and };
  // Oldest waiting reviews first, so nothing sits unnoticed.
  const pendingFirst = query.filter === "pending" || query.filter === "overdue";
  const [total, rows] = await Promise.all([
    Task.countDocuments(filter),
    Task.find(filter)
      .sort(pendingFirst ? { submittedAt: 1, _id: 1 } : { updatedAt: -1, _id: -1 })
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .populate("project", "name")
      .populate("department", DEPT_REF_FIELDS)
      .populate("owner", USER_REF_FIELDS)
      .populate("approvedBy", USER_REF_FIELDS)
      .lean() as Promise<any[]>,
  ]);
  const items = rows.map((t): TaskReviewRowDTO => {
    const inReview = t.status === "IN_REVIEW";
    return {
      id: t._id.toString(),
      taskNumber: t.taskNumber,
      title: t.title,
      project: t.project ? { id: t.project._id.toString(), name: t.project.name } : null,
      department: toDepartmentRef(t.department),
      owner: toUserRef(t.owner),
      status: t.status as TaskStatus,
      reviewStatus: inReview ? "PENDING" : t.status === "CHANGES_REQUESTED" ? "CHANGES_REQUESTED" : "APPROVED",
      reviewerLabel: APPROVAL_MODE_LABELS[(t.approvalMode ?? "DEPARTMENT") as ApprovalMode],
      approvedBy: toUserRef(t.approvedBy),
      submittedAt: iso(t.submittedAt),
      isOverdue: inReview && !!t.submittedAt && t.submittedAt < overdueBefore,
      canReview: inReview && t.approvalRequired !== false && !workApprovalPending(t) && canReviewTask(ctx, t),
    };
  });
  const why = await unseenTasks(user, items.map((i) => i.id));
  return paginate(items.map((i) => (why.has(i.id) ? { ...i, attention: why.get(i.id) } : i)), total, query.page, query.pageSize);
}

export async function listTasks(user: CurrentUser, query: ListQuery): Promise<Paginated<TaskListItemDTO>> {
  void sweepTaskDeadlines();
  // Tops up monthly recurring services (imported lazily: that service builds on this one).
  // Awaited: on serverless hosting, work left running after the response can be cut off. Throttled, so cheap.
  await import("./recurring-service.service").then((m) => m.sweepRecurringServices()).catch((err) => console.error("[recurring] sweep failed", err));
  if (!hasPermission(user, "task:read")) throw forbidden();
  const ctx = await accessContext(user);
  const self = oid(user.id);
  const and: Filter[] = [
    query.scope === "mine" ? { $or: [{ owner: self }, { collaborators: self }] } : taskVisibilityFilter(ctx),
  ];
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), "i");
    and.push({ $or: [{ title: rx }, { taskNumber: rx }] });
  }
  if (/^[a-f\d]{24}$/i.test(query.project)) and.push({ project: oid(query.project) });
  if (/^[a-f\d]{24}$/i.test(query.department)) and.push({ department: oid(query.department) });
  if (/^[a-f\d]{24}$/i.test(query.owner)) and.push({ owner: oid(query.owner) });
  if (query.status.length) and.push({ status: { $in: query.status } });
  if (query.workQueue === "pending") and.push({ "workApproval.status": "PENDING", status: { $nin: CLOSED_TASK_STATUSES } });
  if (query.workQueue === "unassigned") and.push({ owner: null, status: { $nin: CLOSED_TASK_STATUSES } });
  if (query.priority) and.push({ priority: query.priority });
  if (query.topLevel) and.push({ parentTask: null });
  const now = new Date();
  if (query.due === "overdue") and.push({ dueDate: { $lt: now }, status: { $nin: CLOSED_TASK_STATUSES } });
  if (query.due === "today") and.push({ dueDate: utcDayRange(now) });
  if (query.due === "week") and.push({ dueDate: utcDayRange(now, 8) });
  if (query.due === "none") and.push({ dueDate: null });
  // Upcoming: open work whose start date hasn't come yet (e.g. next month's recurring task).
  if (query.due === "upcoming") and.push({ startDate: { $gt: now }, status: { $nin: CLOSED_TASK_STATUSES } });
  if (query.kind === "recurring") and.push({ recurringService: { $type: "objectId" } });
  if (query.kind === "one-time") and.push({ recurringService: { $not: { $type: "objectId" } }, quickWork: { $ne: true } });
  if (query.kind === "quick") and.push({ quickWork: true });
  if (/^[a-f\d]{24}$/i.test(query.recurringService)) and.push({ recurringService: oid(query.recurringService) });
  if (query.period.length === 7) and.push({ period: query.period });
  else if (query.period.length === 4) and.push({ period: { $regex: `^${query.period}-` } });
  if (/^[a-f\d]{24}$/i.test(query.client)) {
    const ids = await Project.find({ clientRef: oid(query.client) }).distinct("_id");
    and.push({ project: { $in: ids } });
  }
  if (query.from || query.to) {
    const range: Filter = {};
    if (query.from) range.$gte = toDate(query.from);
    if (query.to) range.$lte = toDueDate(query.to);
    and.push({ dueDate: range });
  }
  const filter = { $and: and };
  const skip = (query.page - 1) * query.pageSize;

  let rows: any[];
  if (query.sort === "priority") {
    const ranked = await Task.aggregate<{ _id: Types.ObjectId }>([
      { $match: filter },
      { $addFields: { _rank: { $indexOfArray: [[...TASK_PRIORITIES].reverse(), "$priority"] } } },
      { $sort: { _rank: 1, dueDate: 1, _id: 1 } },
      { $skip: skip },
      { $limit: query.pageSize },
      { $project: { _id: 1 } },
    ]);
    const order = ranked.map((r) => r._id.toString());
    const found = await LIST_POPULATE(Task.find({ _id: { $in: ranked.map((r) => r._id) } }));
    rows = found.sort((a: any, b: any) => order.indexOf(a._id.toString()) - order.indexOf(b._id.toString()));
  } else {
    const field = query.sort.replace(/^-/, "");
    const dir = query.sort.startsWith("-") ? -1 : 1;
    rows = await LIST_POPULATE(Task.find(filter).sort({ [field]: dir, _id: 1 }).skip(skip).limit(query.pageSize));
  }
  const total = await Task.countDocuments(filter);
  const extras = await listExtras(rows);
  const items = rows.map((r) => toListItem(r, ctx, extras));
  const why = await unseenTasks(user, items.map((i) => i.id));
  return paginate(items.map((i) => (why.has(i.id) ? { ...i, attention: why.get(i.id) } : i)), total, query.page, query.pageSize);
}

export async function getTask(user: CurrentUser, id: string): Promise<TaskDetailDTO> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  markSeen(user.id, "task", task._id);
  const t: any = await Task.findById(task._id)
    .populate("project", "name code isArchived")
    .populate("department", DEPT_REF_FIELDS)
    .populate("owner", USER_REF_FIELDS)
    .populate("assignedBy", USER_REF_FIELDS)
    .populate("createdBy", USER_REF_FIELDS)
    .populate("approvedBy", USER_REF_FIELDS)
    .populate("workApproval.requestedBy", USER_REF_FIELDS)
    .populate("workApproval.reviewedBy", USER_REF_FIELDS)
    .populate("collaborators", USER_REF_FIELDS)
    .populate("parentTask", "taskNumber title")
    .populate("milestone", "title")
    .populate("dependencies", "taskNumber title status")
    .populate("blocker.reportedBy", USER_REF_FIELDS)
    .populate("timer.by", USER_REF_FIELDS)
    .populate("timeLog.user", USER_REF_FIELDS)
    .populate("timeLog.editedBy", USER_REF_FIELDS)
    .populate("timeLog.addedBy", USER_REF_FIELDS)
    .populate("checklist.doneBy", USER_REF_FIELDS)
    .lean();

  const r = roles(ctx, task);
  const writable = !project?.isArchived;
  const [subtasks, dependents, comments, activityRows, attachments] = await Promise.all([
    Task.find({ parentTask: task._id }).select("taskNumber title status owner dueDate").populate("owner", USER_REF_FIELDS).sort({ createdAt: 1 }).lean(),
    Task.find({ dependencies: task._id }).select("taskNumber title status").lean(),
    TaskComment.find({ task: task._id, isDeleted: false }).sort({ createdAt: 1 }).populate("author", USER_REF_FIELDS).lean(),
    TaskActivity.find({ task: task._id, ...HIDE_TIME_EDITS }).sort({ createdAt: -1 }).limit(100).populate("actor", USER_REF_FIELDS).lean(),
    listAttachments(user, "Task", task._id, r.manage),
  ]);
  const unresolved = (t.dependencies ?? []).filter((d: any) => !CLOSED_TASK_STATUSES.includes(d.status)).length;
  const extras = { subtasks: new Map([[t._id.toString(), subtasks.length]]), blockedByDeps: new Set(unresolved ? [t._id.toString()] : []) };
  const base = toListItem(t, ctx, extras);
  if (!writable) base.allowedStatuses = [];
  const workers = r.manage || r.owner || r.collaborator;
  const creationDepts = project && writable && hasPermission(user, "task:create") ? taskCreationDepartments(ctx, project) : [];

  const stageLabel = t.stage && t.project?._id ? stageName(await stagesOfProject(t.project._id), t.stage) : null;
  return {
    stageName: stageLabel,
    ...base,
    workApproval: {
      requestedBy: toUserRef(t.workApproval?.requestedBy), requestedAt: iso(t.workApproval?.requestedAt),
      reviewedBy: toUserRef(t.workApproval?.reviewedBy), reviewedAt: iso(t.workApproval?.reviewedAt), comment: t.workApproval?.comment ?? "",
    },
    description: t.description ?? "",
    collaborators: (t.collaborators ?? []).map(toUserRef).filter(Boolean),
    createdBy: toUserRef(t.createdBy),
    milestone: t.milestone ? { id: t.milestone._id.toString(), title: t.milestone.title } : null,
    estimatedHours: t.estimatedHours ?? null,
    actualHours: t.actualHours ?? null,
    completedAt: iso(t.completedAt),
    approvalMode: (t.approvalMode ?? "DEPARTMENT") as ApprovalMode,
    submittedAt: iso(t.submittedAt),
    approvedBy: toUserRef(t.approvedBy),
    approvedAt: iso(t.approvedAt),
    blocker: {
      isBlocked: !!t.blocker?.isBlocked,
      reason: t.blocker?.reason ?? "",
      reportedBy: toUserRef(t.blocker?.reportedBy),
      reportedAt: iso(t.blocker?.reportedAt),
    },
    timer: {
      running: !!t.timer?.running,
      startedAt: iso(t.timer?.startedAt),
      by: toUserRef(t.timer?.by),
      totalSeconds: t.timer?.totalSeconds ?? 0,
      serverNow: new Date().toISOString(),
      log: (t.timeLog ?? []).slice(-50).reverse().map((l: any) => toTimeLogDTO(l, mayEditTime(ctx, t, l))),
      canAdd: !project?.isArchived && !workApprovalPending(t) && mayAddTime(ctx, r, t),
    },
    checklistItems: (t.checklist ?? []).map((c: any) => ({
      id: c._id.toString(),
      text: c.text,
      done: !!c.done,
      doneBy: toUserRef(c.doneBy),
      doneAt: iso(c.doneAt),
    })),
    dependencies: (t.dependencies ?? []).map((d: any) => ({ id: d._id.toString(), taskNumber: d.taskNumber, title: d.title, status: d.status })),
    dependents: dependents.map((d) => ({ id: d._id.toString(), taskNumber: d.taskNumber, title: d.title, status: d.status as TaskStatus })),
    subtasks: subtasks.map((st) => ({
      id: st._id.toString(),
      taskNumber: st.taskNumber,
      title: st.title,
      status: st.status as TaskStatus,
      owner: toUserRef(st.owner),
      dueDate: iso(st.dueDate),
    })),
    unresolvedDependencies: unresolved,
    openSubtasks: subtasks.filter((st) => !CLOSED_TASK_STATUSES.includes(st.status as TaskStatus)).length,
    attachments,
    comments: comments.map((c) => ({
      id: c._id.toString(),
      body: c.body,
      kind: (c.kind ?? "COMMENT") as "COMMENT" | "REVIEW" | "BLOCKER",
      author: toUserRef(c.author),
      createdAt: iso(c.createdAt)!,
      attachments: [],
    })),
    activity: activityRows.map((a) => ({
      id: a._id.toString(),
      action: a.action,
      message: a.message ?? "",
      from: a.from ?? null,
      to: a.to ?? null,
      actor: toUserRef(a.actor),
      createdAt: iso(a.createdAt)!,
    })),
    can: {
      edit: r.reassign && writable,
      reassign: r.reassign && writable,
      requestWorkApproval: writable && r.reassign && !canManageProject(ctx, task.project) && ["BACKLOG", "TODO"].includes(task.status) && task.workApproval?.status !== "PENDING" && !(await authorisedByManager(task)),
      reviewWorkRequest: writable && canManageProject(ctx, task.project) && task.workApproval?.status === "PENDING" && (ctx.isAdmin || s(task.workApproval?.requestedBy) !== user.id),
      review: writable && reviewAvailable(workflowContext(task, r)),
      comment: writable && (workers || canViewTask(ctx, task)),
      updateChecklist: writable && workers && !workApprovalPending(task),
      upload: writable && workers,
      reportBlocker: writable && workers && !CLOSED_TASK_STATUSES.includes(task.status as TaskStatus),
      logHours: writable && (r.manage || r.owner) && !workApprovalPending(task),
      trackTime:
        writable &&
        !workApprovalPending(task) &&
        r.owner &&
        (!!t.timer?.running || ["BACKLOG", "TODO", "ON_HOLD", "IN_PROGRESS", "CHANGES_REQUESTED"].includes(task.status)),
      addSubtask: writable && r.manage && !task.parentTask && creationDepts.length > 0 && !CLOSED_TASK_STATUSES.includes(task.status as TaskStatus),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Create / update / assign                                            */
/* ------------------------------------------------------------------ */

export async function createTask(user: CurrentUser, input: CreateInput): Promise<{ id: string; taskNumber: string; workApprovalStatus: WorkApprovalStatus }> {
  // New tasks come from the Project Manager; everyone else works on the tasks they were given and raises tickets.
  if (!hasPermission(user, "task:create")) throw forbidden("Only a Project Manager can create tasks. Raise a ticket if you need something.");
  const ctx = await accessContext(user);

  // 1. Project: visible, writable, not closed.
  const project = await Project.findById(input.project).select("name code departments isArchived status approvalMode manager").lean();
  if (!project || !canViewProject(ctx, project)) throw notFound("Project not found");
  assertWritable(project);
  if (["COMPLETED", "CANCELLED"].includes(project.status)) {
    throw unprocessable(`This project is ${project.status.toLowerCase()}; new tasks can't be added`);
  }

  const managesProject = canManageProject(ctx, project._id);
  // Non-managers may raise work for any department the Project Manager allocated to the project. For a
  // department that isn't theirs it goes to the Project Manager as a request (they approve and assign).
  const ownDepartment = managesProject || taskCreationDepartments(ctx, project).includes(input.department);
  if (!ownDepartment && !project.departments.some((d) => d.toString() === input.department)) {
    throw forbidden("You can only request work for departments the Project Manager allocated to this project");
  }

  // 2. Department: any active department. One not yet on the project is added to it.
  const inProject = project.departments.some((d) => d.toString() === input.department);
  if (!inProject) {
    const dept = await Department.findById(input.department).select("name status").lean();
    if (!dept) throw unprocessable("Department not found", { department: "Department not found" });
    if (dept.status !== "ACTIVE") throw unprocessable(`${dept.name} is not active`, { department: "Department is not active" });
    await Project.updateOne({ _id: project._id }, { $addToSet: { departments: oid(input.department) } });
  }

  // 3. Owner (optional): allocated to this project under this department. 4. Collaborators: on the project team.
  const ownerId = ownDepartment ? input.owner || null : null;
  const requestApproval = !managesProject && (input.requestProjectApproval || !ownerId);
  if (requestApproval && input.description.trim().length < 3) throw unprocessable("Describe the work for the Project Manager", { description: "A work description is required" });
  const owner = ownerId ? await resolveOwner(project._id, ownerId, input.department, user.id) : null;
  const collaborators = uniq(input.collaborators).filter((c) => c !== ownerId);
  for (const c of collaborators) await resolveCollaborator(project._id, c, ownDepartment ? input.department : null, user.id);

  // 5. Parent, dependencies, milestone.
  let parent: any = null;
  if (input.parentTask) {
    parent = await Task.findById(input.parentTask).select("project parentTask taskNumber title owner department status").lean();
    if (!parent || s(parent.project) !== s(project._id)) throw unprocessable("Parent task not found in this project", { parentTask: "Invalid parent" });
    if (parent.parentTask) throw unprocessable("Subtasks can't have their own subtasks", { parentTask: "Choose a top-level task" });
    if (CLOSED_TASK_STATUSES.includes(parent.status)) throw unprocessable("The parent task is already closed");
  }
  await validateDependencies(project._id, uniq(input.dependencies));
  await validateMilestone(project._id, input.milestone);
  const staged = await stageForTask(project._id, input.department, input.stage);

  const task = await Task.create({
    taskNumber: await generateTaskNumber(),
    title: input.title,
    description: input.description,
    project: project._id,
    department: oid(input.department),
    stage: staged.stage,
    stageSource: staged.stageSource,
    parentTask: parent?._id ?? null,
    milestone: input.milestone ? oid(input.milestone) : null,
    status: input.status,
    priority: input.priority,
    owner: owner?._id ?? null,
    assignedBy: owner && !requestApproval ? oid(user.id) : null,
    workApproval: requestApproval ? { status: "PENDING", requestedBy: oid(user.id), requestedAt: new Date() } : { status: "NOT_REQUIRED" },
    collaborators: collaborators.map(oid),
    dependencies: uniq(input.dependencies).map(oid),
    checklist: input.checklist.map((text) => ({ text })),
    startDate: toDate(input.startDate),
    dueDate: toDueDate(input.dueDate),
    estimatedHours: input.estimatedHours,
    approvalRequired: input.approvalRequired,
    approvalMode: input.approvalMode ?? project.approvalMode ?? "DEPARTMENT",
    createdBy: oid(user.id),
  });

  await activity(task, user.id, "CREATED", `Created ${task.taskNumber} "${task.title}"`);
  if (owner && !requestApproval) await activity(task, user.id, "ASSIGNED", `Assigned to ${owner.name}`, null, owner.name);
  if (requestApproval) {
    await activity(task, user.id, "WORK_APPROVAL_REQUESTED", "Requested Project Manager approval before work starts");
    await notifyWorkRequest(task, user.id);
  }
  if (parent) await activity({ _id: parent._id, project: project._id }, user.id, "SUBTASK_ADDED", `Added subtask ${task.taskNumber} "${task.title}"`);

  if (owner && !requestApproval) {
    await notify({
      recipients: [owner._id],
      actorId: user.id,
      type: "TASK",
      actionable: true,
      title: "New task assigned to you",
      message: `${task.taskNumber} · ${task.title} (${project.name})`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  } else if (!requestApproval) {
    // Nobody picked yet: tell the project manager and the department head so someone gets assigned.
    const dept = await Department.findById(input.department).select("head").lean();
    await notify({
      recipients: [project.manager, dept?.head].filter(Boolean) as Types.ObjectId[],
      actorId: user.id,
      type: "TASK",
      title: "New task needs an assignee",
      message: `${task.taskNumber} · ${task.title} (${project.name})`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  }
  await notify({
    recipients: requestApproval ? [] : collaborators,
    actorId: user.id,
    type: "TASK",
    title: "Added as a collaborator",
    message: `${task.taskNumber} · ${task.title} (${project.name})`,
    link: `/tasks/${task._id}`,
    entityType: "Task",
    entityId: task._id,
  });
  await refreshProjectProgress(project._id);
  return { id: task._id.toString(), taskNumber: task.taskNumber, workApprovalStatus: requestApproval ? "PENDING" : "NOT_REQUIRED" };
}

export async function updateTask(user: CurrentUser, id: string, input: UpdateInput): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  const r = roles(ctx, task);

  const touched = (Object.keys(input) as (keyof UpdateInput)[]).filter((k) => input[k] !== undefined);
  if (input.actualHours !== undefined) assertWorkApproved(task);
  if (!r.manage && !r.reassign) {
    const disallowed = touched.filter((k) => k !== "actualHours" && k !== "stage");
    if (disallowed.length || !r.owner) throw forbidden("You can only log hours and change the stage on this task");
  }

  const update: Record<string, unknown> = {};
  const messages: { action: ActivityAction; message: string; from?: unknown; to?: unknown }[] = [];

  for (const f of ["title", "description", "priority", "estimatedHours", "approvalRequired", "approvalMode"] as const) {
    if (input[f] !== undefined && input[f] !== (task as any)[f]) {
      update[f] = input[f];
      messages.push({
        action: "UPDATED",
        message: f === "approvalMode"
          ? `Approval set to ${APPROVAL_MODE_LABELS[input[f] as ApprovalMode]}`
          : f === "approvalRequired"
            ? input[f] ? "Approval is now required" : "Approval is no longer required"
            : `Changed ${f === "estimatedHours" ? "estimate" : f}`,
        from: f === "description" ? null : (task as any)[f],
        to: f === "description" ? null : input[f],
      });
    }
  }
  if (input.startDate !== undefined) update.startDate = toDate(input.startDate);
  if (input.dueDate !== undefined) {
    update.dueDate = toDueDate(input.dueDate);
    if (s(task.dueDate?.toISOString().slice(0, 10)) !== s(input.dueDate)) {
      messages.push({ action: "UPDATED", message: input.dueDate ? `Due date set to ${input.dueDate}` : "Due date removed" });
    }
  }
  if (input.actualHours !== undefined && input.actualHours !== task.actualHours) {
    update.actualHours = input.actualHours;
    messages.push({ action: "HOURS_LOGGED", message: `Actual hours set to ${input.actualHours ?? 0}`, from: task.actualHours, to: input.actualHours });
  }
  if (input.stage !== undefined && (input.stage || null) !== (task.stage ?? null)) {
    if (!task.project) throw unprocessable("Only project tasks have workflow stages", { stage: "Not a project task" });
    const staged = await stageForTask(task.project, s(task.department), input.stage || null);
    update.stage = staged.stage;
    update.stageSource = staged.stageSource;
    const stages = await stagesOfProject(task.project);
    messages.push({
      action: "UPDATED",
      message: staged.stage ? `Moved to stage ${stageName(stages, staged.stage) ?? staged.stage}` : "Removed from its workflow stage",
      from: stageName(stages, task.stage) ?? task.stage ?? null,
      to: stageName(stages, staged.stage) ?? staged.stage,
    });
  }
  if (input.milestone !== undefined) {
    await validateMilestone(task.project!, input.milestone);
    update.milestone = input.milestone ? oid(input.milestone) : null;
  }

  let addedCollaborators: string[] = [];
  if (input.collaborators !== undefined) {
    const next = uniq(input.collaborators).filter((c) => c !== s(task.owner));
    const current = (task.collaborators ?? []).map(String);
    addedCollaborators = next.filter((c) => !current.includes(c));
    const removed = current.filter((c) => !next.includes(c));
    const department = s(task.department);
    const assignsDepartment =
      !!project && !!department && (canManageProject(ctx, project._id) || taskCreationDepartments(ctx, project).includes(department));
    for (const c of addedCollaborators) await resolveCollaborator(task.project!, c, assignsDepartment ? department : null, user.id);
    if (addedCollaborators.length || removed.length) {
      update.collaborators = next.map(oid);
      const names = await User.find({ _id: { $in: [...addedCollaborators, ...removed].map(oid) } }).select("name").lean();
      const nameOf = (x: string) => names.find((n) => n._id.toString() === x)?.name ?? "someone";
      addedCollaborators.forEach((c) => messages.push({ action: "COLLABORATOR_ADDED", message: `Added collaborator ${nameOf(c)}` }));
      removed.forEach((c) => messages.push({ action: "COLLABORATOR_REMOVED", message: `Removed collaborator ${nameOf(c)}` }));
    }
  }

  if (input.dependencies !== undefined) {
    const next = uniq(input.dependencies);
    const current = (task.dependencies ?? []).map(String);
    const added = next.filter((d) => !current.includes(d));
    const removed = current.filter((d) => !next.includes(d));
    await validateDependencies(task.project!, added, task._id.toString());
    if (added.length || removed.length) {
      update.dependencies = next.map(oid);
      const refs = await Task.find({ _id: { $in: [...added, ...removed].map(oid) } }).select("taskNumber").lean();
      const numOf = (x: string) => refs.find((n) => n._id.toString() === x)?.taskNumber ?? "a task";
      added.forEach((d) => messages.push({ action: "DEPENDENCY_ADDED", message: `Now depends on ${numOf(d)}` }));
      removed.forEach((d) => messages.push({ action: "DEPENDENCY_REMOVED", message: `No longer depends on ${numOf(d)}` }));
    }
  }

  if (!Object.keys(update).length) return;
  await Task.updateOne({ _id: task._id }, { $set: update }, { runValidators: true });
  for (const m of messages) await activity(task, user.id, m.action, m.message, m.from ?? null, m.to ?? null);
  if (addedCollaborators.length) {
    await notify({
      recipients: addedCollaborators,
      actorId: user.id,
      type: "TASK",
      title: "Added as a collaborator",
      message: `${task.taskNumber} · ${update.title ?? task.title}`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  }
}

export async function assignTask(user: CurrentUser, id: string, input: z.output<typeof assignTaskSchema>, expectedUpdatedAt?: Date): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  if (expectedUpdatedAt && task.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw conflict("This request changed. Review the latest version before approving.");
  assertWritable(project);
  if (!hasPermission(user, "task:manage") || !roles(ctx, task).reassign || !project) throw forbidden("Only the task creator, project manager or department leaders can assign this task");
  if (CLOSED_TASK_STATUSES.includes(task.status as TaskStatus)) throw unprocessable("Reopen the task before reassigning it");
  const managesProject = canManageProject(ctx, task.project);
  if (!managesProject && !taskCreationDepartments(ctx, project).includes(input.department)) throw forbidden("You can only assign work within your department on this project");
  const pending = workApprovalPending(task);
  const requestApproval = !managesProject && (pending || input.requestProjectApproval);
  const approvesRequest = managesProject && pending;
  if (approvesRequest && !ctx.isAdmin && s(task.workApproval?.requestedBy) === user.id) throw forbidden("Another Project Manager must approve your request");
  if (requestApproval && !["BACKLOG", "TODO"].includes(task.status)) throw unprocessable("Request approval before work starts");
  if (requestApproval && task.description.trim().length < 3) throw unprocessable("Add a work description before requesting approval");
  if (input.owner === s(task.owner) && input.department === s(task.department) && !requestApproval && !approvesRequest) return;
  if (!project.departments.some((d) => d.toString() === input.department)) {
    const dept = await Department.findById(input.department).select("name status").lean();
    if (!dept) throw unprocessable("Department not found", { department: "Department not found" });
    if (dept.status !== "ACTIVE") throw unprocessable(`${dept.name} is not active`, { department: "Department is not active" });
    await Project.updateOne({ _id: project._id }, { $addToSet: { departments: oid(input.department) } });
  }

  const newOwner = await resolveOwner(project._id, input.owner, input.department, user.id);
  const previousOwner = task.owner ? await User.findById(task.owner).select("name").lean() : null;

  const result = await Task.updateOne(
    { _id: task._id, updatedAt: task.updatedAt },
    {
      $set: {
        owner: newOwner._id, department: oid(input.department), assignedBy: requestApproval ? null : oid(user.id),
        ...(requestApproval ? { workApproval: { status: "PENDING", requestedBy: oid(user.id), requestedAt: new Date(), reviewedBy: null, reviewedAt: null, comment: "" } } : {}),
        ...(approvesRequest ? { "workApproval.status": "APPROVED", "workApproval.reviewedBy": oid(user.id), "workApproval.reviewedAt": new Date(), "workApproval.comment": "" } : {}),
      },
      $pull: { collaborators: newOwner._id },
    }
  );
  if (!result.modifiedCount) throw conflict("This task changed. Refresh it and try again.");
  await stopTimer(task, user.id, "AUTO", "Task reassigned");
  if (requestApproval) {
    await activity(task, user.id, "WORK_APPROVAL_REQUESTED", `Requested Project Manager approval to assign ${newOwner.name}`);
    await notifyWorkRequest(task, user.id);
    return;
  }
  if (approvesRequest) {
    await activity(task, user.id, "WORK_APPROVED", `Work approved and assigned to ${newOwner.name}`);
    await notify({ recipients: [task.workApproval?.requestedBy, task.createdBy, ...(task.collaborators ?? [])], actorId: user.id, type: "REVIEW", title: "Project work request approved",
      message: `${task.taskNumber} · ${task.title}`, link: `/tasks/${task._id}`, entityType: "Task", entityId: task._id });
  }
  await activity(task, user.id, "ASSIGNED", `Reassigned from ${previousOwner?.name ?? "nobody"} to ${newOwner.name}`, previousOwner?.name ?? null, newOwner.name);
  await notify({
    recipients: [newOwner._id],
    actorId: user.id,
    type: "TASK",
    actionable: true,
    title: "Task assigned to you",
    message: `${task.taskNumber} · ${task.title} (${project.name})`,
    link: `/tasks/${task._id}`,
    entityType: "Task",
    entityId: task._id,
  });
  if (previousOwner && s(previousOwner._id) !== s(newOwner._id)) {
    await notify({
      recipients: [previousOwner._id],
      actorId: user.id,
      type: "TASK",
      title: "Task reassigned",
      message: `${task.taskNumber} · ${task.title} is now assigned to ${newOwner.name}.`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  }
}

/** Review of the proposed work and assignment before execution, separate from completion review. */
/**
 * Whether a Project Manager (or Super Admin) has already authorised the work: they created or assigned the task,
 * or approved a request for it. Asking them again would only block work they handed out. If they asked for
 * changes, it has to be requested again.
 */
async function authorisedByManager(task: any): Promise<boolean> {
  const state = task.workApproval?.status;
  if (state === "APPROVED") return true;
  if (state === "PENDING" || state === "CHANGES_REQUESTED") return false;
  const people = [task.createdBy, task.assignedBy].filter(Boolean).map((u: any) => u._id ?? u);
  if (!people.length) return false;
  const managers = await Promise.all([getRoleByKey("PROJECT_MANAGER"), getRoleByKey("SUPER_ADMIN")]);
  return !!(await User.exists({ _id: { $in: people }, role: { $in: managers.map((r) => oid(r.id)) } }));
}

export async function workApprovalAction(user: CurrentUser, id: string, input: z.output<typeof workApprovalSchema>): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  if (!project || !hasPermission(user, "task:manage")) throw forbidden();
  const manager = canManageProject(ctx, task.project);
  if (input.action === "REQUEST") {
    if (manager || !roles(ctx, task).reassign) throw forbidden("Only the work requester or department leaders can request approval");
    if (!["BACKLOG", "TODO"].includes(task.status) || task.timer?.running) throw unprocessable("Request approval before work starts");
    if (task.workApproval?.status === "PENDING") throw conflict("This request is already awaiting Project Manager approval");
    if (await authorisedByManager(task)) throw conflict("The Project Manager already assigned this work. You can start it now.");
    if (task.description.trim().length < 3) throw unprocessable("Add a work description before requesting approval");
    const result = await Task.updateOne({ _id: task._id, updatedAt: task.updatedAt }, { $set: {
      assignedBy: null, workApproval: { status: "PENDING", requestedBy: oid(user.id), requestedAt: new Date(), reviewedBy: null, reviewedAt: null, comment: input.comment },
    } });
    if (!result.modifiedCount) throw conflict("This task changed. Refresh it and try again.");
    await activity(task, user.id, "WORK_APPROVAL_REQUESTED", "Requested Project Manager approval before work starts");
    await notifyWorkRequest(task, user.id);
    return;
  }
  if (!manager || (!ctx.isAdmin && s(task.workApproval?.requestedBy) === user.id)) throw forbidden("Only another manager of this project can review this work request");
  if (task.workApproval?.status !== "PENDING") throw conflict("This work request is no longer pending");
  if (input.action === "APPROVE") {
    if (!task.owner) throw unprocessable("Choose an assignee to approve and assign this request");
    await assignTask(user, id, { department: s(task.department), owner: s(task.owner), requestProjectApproval: false }, task.updatedAt);
    return;
  }
  const result = await Task.updateOne({ _id: task._id, updatedAt: task.updatedAt, "workApproval.status": "PENDING" }, { $set: {
    "workApproval.status": "CHANGES_REQUESTED", "workApproval.reviewedBy": oid(user.id), "workApproval.reviewedAt": new Date(), "workApproval.comment": input.comment,
  } });
  if (!result.modifiedCount) throw conflict("This task changed. Refresh it and try again.");
  await activity(task, user.id, "WORK_CHANGES_REQUESTED", `Requested changes to work description: ${input.comment.slice(0, 400)}`);
  await notify({ recipients: [task.workApproval?.requestedBy, task.createdBy], actorId: user.id, type: "REVIEW", title: "Changes requested to project work",
    message: `${task.taskNumber} · ${input.comment.slice(0, 160)}`, link: `/tasks/${task._id}`, entityType: "Task", entityId: task._id });
}

/* ------------------------------------------------------------------ */
/* Workflow                                                            */
/* ------------------------------------------------------------------ */

export async function changeTaskStatus(user: CurrentUser, id: string, status: TaskStatus, note: string): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  const r = roles(ctx, task);
  const from = task.status as TaskStatus;
  if (from === status) return;
  assertWorkApproved(task);

  const allowed = allowedTransitions(workflowContext(task, r));
  if (!allowed.includes(status)) {
    if (status === "COMPLETED" && task.approvalRequired !== false) {
      throw unprocessable("This task requires approval. Submit it for review instead of completing it.");
    }
    if (status === "CHANGES_REQUESTED") throw unprocessable("Use the review action to request changes.");
    throw unprocessable(`You can't move this task from ${humanize(from)} to ${humanize(status)}.`);
  }
  if (DEPENDENCY_GATED_STATUSES.includes(status)) {
    const open = await unresolvedDependencies(task.dependencies ?? []);
    if (open.length) {
      throw unprocessable(`Blocked by unfinished dependencies: ${open.map((d) => d.taskNumber).join(", ")}`);
    }
  }
  if (status === "COMPLETED") {
    const openSubs = await Task.countDocuments({ parentTask: task._id, status: { $nin: CLOSED_TASK_STATUSES } });
    if (openSubs) throw unprocessable(`Close the ${openSubs} open subtask(s) first.`);
  }

  const set: Record<string, unknown> = { status };
  if (status === "IN_REVIEW") set.submittedAt = new Date();
  if (status === "COMPLETED") set.completedAt = new Date();
  if (from === "COMPLETED") Object.assign(set, { completedAt: null, approvedBy: null, approvedAt: null });
  await Task.updateOne({ _id: task._id }, { $set: set });
  if (status !== "IN_PROGRESS") await stopTimer(task, user.id, "AUTO", `Task moved to ${humanize(status)}`);
  // "Start work" / "Resume work" by the owner starts the clock too, so nobody has to press Start separately.
  else if (r.owner) await startTaskTimer(task, user.id, true);

  const action: ActivityAction = status === "IN_REVIEW" ? "SUBMITTED_FOR_REVIEW" : from === "COMPLETED" || from === "CANCELLED" ? "REOPENED" : "STATUS_CHANGED";
  await activity(task, user.id, action, `${humanize(from)} → ${humanize(status)}${note ? `: ${note}` : ""}`, from, status);
  if (note) await TaskComment.create({ task: task._id, author: oid(user.id), body: note, kind: "COMMENT" });

  if (status === "IN_REVIEW") {
    await notify({
      recipients: await reviewersFor(task),
      actorId: user.id,
      type: "REVIEW",
      title: "Task submitted for review",
      message: `${task.taskNumber} · ${task.title}`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  } else if (s(task.owner) !== user.id) {
    await notify({
      recipients: [task.owner],
      actorId: user.id,
      type: "TASK",
      title: `Task moved to ${humanize(status)}`,
      message: `${task.taskNumber} · ${task.title}`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  }
  // The Project Manager follows every status change on their project's tasks (informational).
  if (status !== "IN_REVIEW") {
    await notify({ recipients: await projectManagersFor(task.project!), actorId: user.id, type: "TASK", title: `Task moved to ${humanize(status)}`, message: `${task.taskNumber} · ${task.title}`, link: `/tasks/${task._id}`, entityType: "Task", entityId: task._id });
  }
  if (status === "COMPLETED") await (await import("./work-plan.service")).onTaskCompleted(task._id, user.id);
  await refreshProjectProgress(task.project);
}

export async function reviewTask(user: CurrentUser, id: string, decision: "APPROVE" | "REQUEST_CHANGES", comment: string): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  assertWorkApproved(task);
  const r = roles(ctx, task);
  if (task.status !== "IN_REVIEW") throw unprocessable("Only tasks in review can be approved or sent back");
  if (!reviewAvailable(workflowContext(task, r))) {
    throw forbidden(
      isOwner(ctx, task)
        ? "You can't review your own task"
        : `This task must be reviewed by: ${APPROVAL_MODE_LABELS[(task.approvalMode ?? "DEPARTMENT") as ApprovalMode]}`
    );
  }

  if (decision === "APPROVE") {
    const [openSubs, openDeps] = await Promise.all([
      Task.countDocuments({ parentTask: task._id, status: { $nin: CLOSED_TASK_STATUSES } }),
      unresolvedDependencies(task.dependencies ?? []),
    ]);
    if (openSubs) throw unprocessable(`Can't approve: ${openSubs} subtask(s) are still open.`);
    if (openDeps.length) throw unprocessable(`Can't approve: waiting on ${openDeps.map((d) => d.taskNumber).join(", ")}.`);
    await stopTimer(task, user.id, "AUTO", "Task completed");
    const now = new Date();
    await Task.updateOne(
      { _id: task._id },
      { $set: { status: "COMPLETED", completedAt: now, approvedBy: oid(user.id), approvedAt: now, "blocker.isBlocked": false } }
    );
    if (comment) await TaskComment.create({ task: task._id, author: oid(user.id), body: comment, kind: "REVIEW" });
    await activity(task, user.id, "APPROVED", `Approved and completed${comment ? `: ${comment}` : ""}`, "IN_REVIEW", "COMPLETED");
    // Verified: the Project Manager and the department head follow it, and a finished work plan is announced once.
    await notify({ recipients: await supervisorsFor(task), actorId: user.id, type: "REVIEW", title: "Task verified", message: `${task.taskNumber} · ${task.title} was verified.`, link: `/tasks/${task._id}`, entityType: "Task", entityId: task._id });
    await (await import("./work-plan.service")).onTaskCompleted(task._id, user.id);
    await notify({
      recipients: [task.owner, ...(task.collaborators ?? [])],
      actorId: user.id,
      type: "REVIEW",
      title: "Task approved",
      message: `${task.taskNumber} · ${task.title} was approved and completed.`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  } else {
    await stopTimer(task, user.id, "AUTO", "Changes requested");
    await Task.updateOne({ _id: task._id }, { $set: { status: "CHANGES_REQUESTED" } });
    await TaskComment.create({ task: task._id, author: oid(user.id), body: comment, kind: "REVIEW" });
    await activity(task, user.id, "CHANGES_REQUESTED", `Requested changes: ${comment}`, "IN_REVIEW", "CHANGES_REQUESTED");
    await notify({
      recipients: [task.owner],
      actorId: user.id,
      type: "REVIEW",
      title: "Changes requested",
      message: `${task.taskNumber} · ${task.title}: ${comment.slice(0, 140)}`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  }
  await refreshProjectProgress(task.project);
}

export async function setBlocker(user: CurrentUser, id: string, action: "REPORT" | "CLEAR", reason: string): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  const r = roles(ctx, task);
  if (!(r.manage || r.owner || r.collaborator)) throw forbidden("Only people working on this task can report blockers");

  if (action === "REPORT") {
    if (CLOSED_TASK_STATUSES.includes(task.status as TaskStatus)) throw unprocessable("This task is already closed");
    await Task.updateOne(
      { _id: task._id },
      { $set: { blocker: { isBlocked: true, reason, reportedBy: oid(user.id), reportedAt: new Date() } } }
    );
    await TaskComment.create({ task: task._id, author: oid(user.id), body: reason, kind: "BLOCKER" });
    await activity(task, user.id, "BLOCKER_REPORTED", `Reported a blocker: ${reason}`);
    await notify({
      recipients: await supervisorsFor(task),
      actorId: user.id,
      type: "TASK",
      title: "Blocker reported",
      message: `${task.taskNumber} · ${task.title}: ${reason.slice(0, 140)}`,
      link: `/tasks/${task._id}`,
      entityType: "Task",
      entityId: task._id,
    });
  } else {
    if (!task.blocker?.isBlocked) return;
    await Task.updateOne({ _id: task._id }, { $set: { "blocker.isBlocked": false } });
    await activity(task, user.id, "BLOCKER_CLEARED", "Cleared the blocker");
  }
}

/* ------------------------------------------------------------------ */
/* Work timer                                                          */
/* ------------------------------------------------------------------ */

/**
 * Closes the running timer session (if any). Atomic and idempotent: the update only
 * matches while the same session is still running, so concurrent calls can't double-count.
 */
async function stopTimer(task: any, actorId: string, kind: "PAUSED" | "AUTO", reason = ""): Promise<boolean> {
  const startedAt: Date | undefined = task.timer?.startedAt;
  if (!task.timer?.running || !startedAt) return false;
  const endedAt = new Date();
  const seconds = Math.max(0, Math.round((endedAt.getTime() - new Date(startedAt).getTime()) / 1000));
  const total = (task.timer.totalSeconds ?? 0) + seconds;
  const res = await Task.updateOne(
    { _id: task._id, "timer.running": true, "timer.startedAt": startedAt },
    {
      $set: {
        "timer.running": false,
        "timer.startedAt": null,
        "timer.by": null,
        "timer.totalSeconds": total,
        actualHours: Math.round((total / 3600) * 100) / 100,
      },
      $push: {
        timeLog: { user: task.timer.by ?? oid(actorId), startedAt, endedAt, seconds, pauseReason: reason, endKind: kind },
      },
    }
  );
  if (!res.modifiedCount) return false;
  task.timer.running = false;
  task.timer.totalSeconds = total;
  return true;
}

/** Whoever created the task, and Super Admin: any entry, at any time. */
const controlsTime = (ctx: AccessContext, task: any) => ctx.isAdmin || String(task.createdBy?._id ?? task.createdBy) === ctx.user.id;

/** Plus the person who tracked the time, for their own entries. Closing the task doesn't end this. */
function mayEditTime(ctx: AccessContext, task: any, entry: any): boolean {
  return controlsTime(ctx, task) || String(entry.user?._id ?? entry.user) === ctx.user.id;
}

/** Hand-added time is credited to the owner, so there has to be one. */
function mayAddTime(ctx: AccessContext, r: ReturnType<typeof roles>, task: any): boolean {
  return !!task.owner && (r.owner || controlsTime(ctx, task));
}

const saveActualHours = (taskId: unknown, totalSeconds: number) =>
  Task.updateOne({ _id: taskId }, { $set: { actualHours: Math.round((totalSeconds / 3600) * 100) / 100 } });

export async function editTaskTime(user: CurrentUser, id: string, input: EditTimeEntryInput): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  if (!input.entryId) {
    assertWorkApproved(task);
    if (!mayAddTime(ctx, roles(ctx, task), task)) throw forbidden("You can't add time to this task");
    const added = await addTimeEntry(Task, task._id, task.owner, input, user.id);
    await saveActualHours(task._id, added.totalSeconds);
    await activity(task, user.id, "UPDATED", input.reason ? `Added time: ${input.reason}` : "Added time", null, `${added.seconds} s`);
    return;
  }
  const entry = findTimeEntry(task, input.entryId);
  if (!mayEditTime(ctx, task, entry)) throw forbidden("You can't change this time entry");
  const { seconds, totalSeconds } = await applyTimeEdit(Task, task._id, entry, input, user.id);
  await saveActualHours(task._id, totalSeconds);
  await activity(task, user.id, "UPDATED", input.reason ? `Changed a time entry: ${input.reason}` : "Changed a time entry", `${entry.seconds} s`, `${seconds} s`);
}

export async function setTimer(user: CurrentUser, id: string, action: "START" | "PAUSE", reason: string): Promise<void> {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  const r = roles(ctx, task);
  if (!r.owner) throw forbidden("Only the task owner can track time on this task");

  if (action === "PAUSE") {
    if (!task.timer?.running) return;
    const stopped = await stopTimer(task, user.id, "PAUSED", reason);
    if (stopped) await activity(task, user.id, "TIMER_PAUSED", reason ? `Paused work: ${reason}` : "Paused work");
    return;
  }

  assertWorkApproved(task);
  if (task.timer?.running) return;
  if (!["BACKLOG", "TODO", "ON_HOLD", "IN_PROGRESS", "CHANGES_REQUESTED"].includes(task.status)) {
    throw unprocessable("Time can't be tracked on a task that is in review or closed.");
  }
  const other = await Task.findOne({ "timer.running": true, "timer.by": oid(user.id), _id: { $ne: task._id } }).select("taskNumber").lean();
  if (other) throw unprocessable(`Pause ${other.taskNumber} first. Only one timer can run at a time.`);

  // Starting work moves the task to In Progress (runs the normal dependency / permission checks),
  // which starts the timer itself; otherwise start it here.
  if (task.status !== "IN_PROGRESS") await changeTaskStatus(user, id, "IN_PROGRESS", "");
  else await startTaskTimer(task, user.id, false);
}

/**
 * Starts the owner's timer on `task`. One timer per person: with `pausePrevious` a timer running on another
 * task is paused first (the person just chose to start this one); without it the caller has already refused.
 */
async function startTaskTimer(task: any, userId: string, pausePrevious: boolean): Promise<void> {
  if (pausePrevious) {
    const others = await Task.find({ "timer.running": true, "timer.by": oid(userId), _id: { $ne: task._id } }).select("taskNumber project timer");
    for (const other of others) {
      if (await stopTimer(other, userId, "PAUSED", `Paused to work on ${task.taskNumber}`)) {
        await activity(other, userId, "TIMER_PAUSED", `Paused work: switched to ${task.taskNumber}`);
      }
    }
  }
  const res = await Task.updateOne(
    { _id: task._id, "timer.running": { $ne: true } },
    { $set: { "timer.running": true, "timer.startedAt": new Date(), "timer.by": oid(userId) } }
  );
  if (res.modifiedCount) await activity(task, userId, "TIMER_STARTED", "Started working");
}

/* ------------------------------------------------------------------ */
/* Comments & checklist                                                */
/* ------------------------------------------------------------------ */

export async function addComment(user: CurrentUser, id: string, body: string): Promise<void> {
  const { task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  await TaskComment.create({ task: task._id, author: oid(user.id), body });
  await activity(task, user.id, "COMMENTED", `Commented: ${body.slice(0, 120)}`);
  await notify({
    recipients: [task.owner, task.assignedBy, ...(task.collaborators ?? [])],
    actorId: user.id,
    type: "TASK",
    title: `New comment on ${task.taskNumber}`,
    message: body.slice(0, 160),
    link: `/tasks/${task._id}`,
    entityType: "Task",
    entityId: task._id,
  });
}

async function loadForChecklist(user: CurrentUser, id: string) {
  const { ctx, task, project } = await loadTaskForUser(user, id);
  assertWritable(project);
  assertWorkApproved(task);
  const r = roles(ctx, task);
  if (!(r.manage || r.owner || r.collaborator)) throw forbidden("Only people working on this task can update its checklist");
  return task;
}

export async function addChecklistItem(user: CurrentUser, id: string, text: string): Promise<void> {
  const task = await loadForChecklist(user, id);
  if ((task.checklist?.length ?? 0) >= 50) throw unprocessable("A checklist can have at most 50 items");
  await Task.updateOne({ _id: task._id }, { $push: { checklist: { text } } });
  await activity(task, user.id, "CHECKLIST_UPDATED", `Added checklist item "${text}"`);
}

export async function updateChecklistItem(user: CurrentUser, id: string, itemId: string, patch: { text?: string; done?: boolean }): Promise<void> {
  const task = await loadForChecklist(user, id);
  const item = task.checklist?.find((c: any) => c._id.toString() === itemId);
  if (!item) throw notFound("Checklist item not found");
  const set: Record<string, unknown> = {};
  if (patch.text !== undefined) set["checklist.$.text"] = patch.text;
  if (patch.done !== undefined && patch.done !== item.done) {
    set["checklist.$.done"] = patch.done;
    set["checklist.$.doneBy"] = patch.done ? oid(user.id) : null;
    set["checklist.$.doneAt"] = patch.done ? new Date() : null;
  }
  if (!Object.keys(set).length) return;
  await Task.updateOne({ _id: task._id, "checklist._id": oid(itemId) }, { $set: set });
  await activity(
    task,
    user.id,
    "CHECKLIST_UPDATED",
    patch.done === undefined ? `Edited checklist item "${patch.text}"` : `${patch.done ? "Checked" : "Unchecked"} "${patch.text ?? item.text}"`
  );
}

export async function deleteChecklistItem(user: CurrentUser, id: string, itemId: string): Promise<void> {
  const task = await loadForChecklist(user, id);
  const item = task.checklist?.find((c: any) => c._id.toString() === itemId);
  if (!item) throw notFound("Checklist item not found");
  await Task.updateOne({ _id: task._id }, { $pull: { checklist: { _id: oid(itemId) } } });
  await activity(task, user.id, "CHECKLIST_UPDATED", `Removed checklist item "${item.text}"`);
}

