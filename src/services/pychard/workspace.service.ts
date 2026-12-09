import "server-only";
import { randomBytes } from "node:crypto";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { OPEN_TASK_STATUSES, TASK_STATUSES, type TaskPriority, type TaskStatus } from "@/lib/constants";
import type { StageConfig } from "@/lib/stages";
import type { UpdateStagesInput } from "@/lib/validations/pychard";
import { Department, Milestone, Project, ProjectDepartment, ProjectMember, Task, User } from "@/models";
import type { PychardDeptDetail, PychardPending, PychardPendingItem, PychardPendingKind, PychardProgress, PychardProjectDepartment, PychardStage, PychardWorker, WorkerStatus, PychardStageTask, PychardWorkspaceDTO, StageStatus } from "@/types/pychard";
import { DEPT_REF_FIELDS, iso, toUserRef, USER_REF_FIELDS } from "../mappers";
import { progressGroups } from "../progress.service";
import { oid } from "../scope";
import { resolveStages } from "../stage-core";
import { EMPTY, toProjectRow } from "./analytics.service";
import { assertProject, managesProject, seesDepartment, type PychardScope } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A stage's state, from its own tasks:
 *   Completed  it has work and all of it (except cancelled) is completed.
 *   Blocked    an open task in it has a reported blocker.
 *   Active     something is in progress or already completed in it.
 *   Pending    nothing started yet (or no tasks).
 * The terminal stage is Completed only once the project itself is closed.
 */
export function stageStatus(p: PychardProgress): StageStatus {
  if (p.total - p.cancelled > 0 && p.completed === p.total - p.cancelled) return "COMPLETED";
  if (p.blocked) return "BLOCKED";
  if (p.inProgress || p.completed) return "ACTIVE";
  return "PENDING";
}

async function loadProject(scope: PychardScope, id: string) {
  assertProject(scope, id);
  const project: any = await Project.findById(id).populate("manager", USER_REF_FIELDS).populate("departments", DEPT_REF_FIELDS).lean();
  if (!project) throw notFound("Project not found");
  return project;
}

export async function pychardWorkspace(scope: PychardScope, id: string): Promise<PychardWorkspaceDTO> {
  const project = await loadProject(scope, id);
  const config = await resolveStages(project);
  const match = { project: project._id };
  const [byStage, byProject, extras, milestones, msCounts, memberCount, byDept, deptTasks] = await Promise.all([
    progressGroups(match, "stage"),
    progressGroups(match, "project"),
    Task.aggregate([
      { $match: { ...match, stage: { $ne: null } } },
      { $group: {
        _id: "$stage",
        departments: { $addToSet: "$department" },
        owners: { $addToSet: "$owner" },
        collaborators: { $push: "$collaborators" },
        openDue: { $max: { $cond: [{ $in: ["$status", OPEN_TASK_STATUSES] }, "$dueDate", null] } },
        anyDue: { $max: "$dueDate" },
      } },
    ]),
    Milestone.find({ project: project._id }).sort({ dueDate: 1 }).lean(),
    Task.aggregate([{ $match: { ...match, milestone: { $ne: null } } }, { $group: { _id: "$milestone", total: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } } } }]),
    ProjectMember.countDocuments({ project: project._id, isActive: true }),
    progressGroups({ ...match, department: { $ne: null } }, "department"),
    // Cancelled tasks are loaded too: time logged on them was still worked. They are left out of everything else.
    Task.find({ ...match, department: { $ne: null } })
      .select("department owner collaborators status title taskNumber blocker dueDate startDate completedAt updatedAt timer timeLog.user timeLog.seconds timeLog.startedAt timeLog.endedAt estimatedHours checklist.done workApproval.status")
      .populate("owner", "name")
      .lean(),
  ]);

  const deptIds = new Set<string>();
  const userIds = new Set<string>();
  for (const e of extras) {
    for (const d of e.departments) if (d) deptIds.add(String(d));
    for (const u of e.owners) if (u) userIds.add(String(u));
    for (const list of e.collaborators) for (const u of list ?? []) userIds.add(String(u));
  }
  const [depts, users] = await Promise.all([
    Department.find({ _id: { $in: [...deptIds].map(oid) } }).select("name color").lean(),
    User.find({ _id: { $in: [...userIds].map(oid) } }).select(USER_REF_FIELDS).lean(),
  ]);

  const departments = await projectDepartments(scope, project, byDept, deptTasks as any[]);
  const overall = byProject.get(String(project._id)) ?? EMPTY;
  const enabled = config.filter((s) => s.enabled);
  const stages: PychardStage[] = enabled.map((s, order) => {
    if (s.terminal) {
      const done = project.status === "COMPLETED";
      return { key: s.key, name: s.name, order, terminal: true, status: done ? "COMPLETED" : "PENDING", progress: { ...overall }, departments: [], people: [], expectedCompletion: iso(project.endDate) };
    }
    const progress = byStage.get(s.key) ?? EMPTY;
    const e = extras.find((x) => x._id === s.key);
    const ids = e ? new Set<string>([...e.owners.filter(Boolean).map(String), ...e.collaborators.flat().filter(Boolean).map(String)]) : new Set<string>();
    return {
      key: s.key,
      name: s.name,
      order,
      terminal: false,
      status: stageStatus(progress),
      progress,
      departments: depts.filter((d) => e?.departments.some((x: any) => String(x) === String(d._id))).map((d: any) => ({ id: String(d._id), name: d.name, color: d.color ?? "#6366f1" })),
      people: users.filter((u) => ids.has(String(u._id))).map((u) => toUserRef(u)!),
      expectedCompletion: iso(e?.openDue ?? e?.anyDue ?? null),
    };
  });

  // Tasks with no stage, or whose stage was disabled since, still count in the project's progress.
  const enabledKeys = new Set(enabled.map((s) => s.key));
  const leftover = [...byStage.entries()].filter(([k]) => !enabledKeys.has(k)).map(([, v]) => v);
  const unstaged = leftover.reduce<PychardProgress>((a, p) => ({ total: a.total + p.total, completed: a.completed + p.completed, inProgress: a.inProgress + p.inProgress, pending: a.pending + p.pending, cancelled: a.cancelled + p.cancelled, overdue: a.overdue + p.overdue, blocked: a.blocked + p.blocked, percent: 0 }), { ...EMPTY });
  unstaged.percent = unstaged.total - unstaged.cancelled > 0 ? Math.round((unstaged.completed / (unstaged.total - unstaged.cancelled)) * 100) : 0;

  return {
    project: {
      ...toProjectRow(scope, project, overall),
      description: project.description ?? "",
      priority: project.priority as TaskPriority,
      departments: (project.departments ?? []).map((d: any) => ({ id: String(d._id), name: d.name, color: d.color ?? "#6366f1" })),
      memberCount,
    },
    stages,
    departments,
    unstaged,
    stageConfig: config,
    milestones: milestones.map((m: any) => {
      const c = msCounts.find((x) => String(x._id) === String(m._id));
      return { id: String(m._id), title: m.title, dueDate: iso(m.dueDate), status: m.status, taskCount: c?.total ?? 0, completedTaskCount: c?.done ?? 0 };
    }),
    can: { ...scope.can, manageThisProject: managesProject(scope, id) },
  };
}

const WORKING = ["IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED"];
const DAY = 86_400_000;
const MAX_ITEMS = 8;

/** Task-level reasons for waiting, in the order the card lists them (most urgent first). */
const TASK_PENDING: { kind: PychardPendingKind; label: string; test: (t: any, now: number) => boolean }[] = [
  { kind: "BLOCKED", label: "Blocked", test: (t) => !!t.blocker?.isBlocked },
  { kind: "OVERDUE", label: "Overdue", test: (t, now) => !!t.dueDate && new Date(t.dueDate).getTime() < now },
  { kind: "CHANGES_REQUESTED", label: "Changes requested", test: (t) => t.status === "CHANGES_REQUESTED" },
  { kind: "IN_REVIEW", label: "Waiting for approval", test: (t) => t.status === "IN_REVIEW" },
  { kind: "WORK_APPROVAL", label: "Waiting for work approval", test: (t) => t.workApproval?.status === "PENDING" },
  { kind: "UNASSIGNED", label: "No owner yet", test: (t) => !t.owner },
  { kind: "ON_HOLD", label: "On hold", test: (t) => t.status === "ON_HOLD" },
  { kind: "NOT_STARTED", label: "Not started yet", test: (t) => t.status === "BACKLOG" || t.status === "TODO" },
];

type WorkerAcc = { open: number; completed: number; working: boolean; blocked: boolean; current: string | null; overdue: number; nextDue: number | null; seconds: number; running: boolean };
type DeptAcc = {
  workers: Map<string, WorkerAcc>;
  logged: number; former: number; runningNow: number;
  est: number; estOpen: number; estCount: number; counted: number;
  byStatus: Record<TaskStatus, number>;
  completed7: number;
  checklist: { total: number; done: number };
  firstWork: number | null; lastWork: number | null;
  minStart: number | null; maxDue: number | null; maxOpenDue: number | null; maxCompleted: number | null; lastActivity: number | null;
  next: any | null;
  open: number;
  pending: Map<PychardPendingKind, any[]>;
};

const ms = (d: unknown): number | null => (d ? new Date(d as string).getTime() : null);
const minOf = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.min(a, b));
const maxOf = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.max(a, b));
const isoMs = (v: number | null) => (v == null ? null : new Date(v).toISOString());

function newDept(): DeptAcc {
  return {
    workers: new Map(), logged: 0, former: 0, runningNow: 0, est: 0, estOpen: 0, estCount: 0, counted: 0,
    byStatus: Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>,
    completed7: 0, checklist: { total: 0, done: 0 },
    firstWork: null, lastWork: null, minStart: null, maxDue: null, maxOpenDue: null, maxCompleted: null, lastActivity: null,
    next: null, open: 0, pending: new Map(),
  };
}

/**
 * Each department's progress (the same formula as everywhere), who is working in it, and the detail behind the
 * department card: hours, dates, status counts and what is still waiting. A person's state comes only from their
 * own tasks in this project: blocked if an open task has a reported blocker, working if one is in progress or
 * review, done if everything they have is finished, otherwise waiting. Task titles are shown only for departments
 * the viewer may see in detail; one person's hours only to themselves or with `pychard:contributions`.
 */
async function projectDepartments(scope: PychardScope, project: any, byDept: Map<string, PychardProgress>, tasks: any[]): Promise<PychardProjectDepartment[]> {
  const now = Date.now();
  const deptIds = new Set<string>([...(project.departments ?? []).map((d: any) => String(d._id)), ...tasks.map((t) => String(t.department))]);
  const acc = new Map<string, DeptAcc>();
  const statusById = new Map<string, string>(tasks.map((t) => [String(t._id), t.status]));

  for (const t of tasks) {
    const dept = String(t.department);
    const a = acc.get(dept) ?? newDept();
    acc.set(dept, a);
    const ownerId = t.owner?._id ? String(t.owner._id) : t.owner ? String(t.owner) : null;
    const people = new Set<string>([...(ownerId ? [ownerId] : []), ...(t.collaborators ?? []).map(String)]);
    const worker = (u: string) => {
      let w = a.workers.get(u);
      if (!w) { w = { open: 0, completed: 0, working: false, blocked: false, current: null, overdue: 0, nextDue: null, seconds: 0, running: false }; a.workers.set(u, w); }
      return w;
    };
    a.byStatus[t.status as TaskStatus] = (a.byStatus[t.status as TaskStatus] ?? 0) + 1;
    a.lastActivity = maxOf(a.lastActivity, ms(t.updatedAt));

    // Time: closed sessions and manual entries are in the log; a running session counts up to now.
    for (const l of t.timeLog ?? []) {
      const u = String(l.user);
      const s = l.seconds ?? 0;
      a.logged += s;
      if (people.has(u)) worker(u).seconds += s; else a.former += s;
      a.firstWork = minOf(a.firstWork, ms(l.startedAt));
      a.lastWork = maxOf(a.lastWork, ms(l.endedAt));
    }
    if (t.timer?.running && t.timer.startedAt) {
      const s = Math.max(0, (now - new Date(t.timer.startedAt).getTime()) / 1000);
      const u = t.timer.by ? String(t.timer.by) : null;
      a.logged += s;
      a.runningNow++;
      if (u && people.has(u)) { const w = worker(u); w.seconds += s; w.running = true; } else a.former += s;
      a.firstWork = minOf(a.firstWork, ms(t.timer.startedAt));
      a.lastWork = now;
    }
    if (t.status === "CANCELLED") continue;

    a.counted++;
    const open = OPEN_TASK_STATUSES.includes(t.status);
    const due = ms(t.dueDate);
    if (typeof t.estimatedHours === "number") { a.est += t.estimatedHours; a.estCount++; if (open) a.estOpen += t.estimatedHours; }
    a.checklist.total += t.checklist?.length ?? 0;
    a.checklist.done += (t.checklist ?? []).filter((c: any) => c.done).length;
    a.minStart = minOf(a.minStart, ms(t.startDate));
    a.maxDue = maxOf(a.maxDue, due);
    if (t.status === "COMPLETED") {
      a.maxCompleted = maxOf(a.maxCompleted, ms(t.completedAt));
      if (t.completedAt && now - new Date(t.completedAt).getTime() <= 7 * DAY) a.completed7++;
    }
    if (open) {
      a.open++;
      a.maxOpenDue = maxOf(a.maxOpenDue, due);
      if (due != null && (!a.next || due < ms(a.next.dueDate)!)) a.next = t;
      for (const p of TASK_PENDING) {
        if (!p.test(t, now)) continue;
        const list = a.pending.get(p.kind) ?? [];
        list.push(t);
        a.pending.set(p.kind, list);
      }
    }

    for (const u of people) {
      const w = worker(u);
      if (open) {
        w.open++;
        if (WORKING.includes(t.status)) { w.working = true; w.current ??= t.title; }
        if (t.blocker?.isBlocked) { w.blocked = true; w.current = t.title; }
        if (due != null) { if (due < now) w.overdue++; w.nextDue = minOf(w.nextDue, due); }
      } else if (t.status === "COMPLETED") w.completed++;
    }
  }

  const userIds = new Set<string>();
  acc.forEach((a) => a.workers.forEach((_, u) => userIds.add(u)));
  const [depts, users, requests] = await Promise.all([
    Department.find({ _id: { $in: [...deptIds].map(oid) } }).select("name color head").populate("head", USER_REF_FIELDS).lean(),
    User.find({ _id: { $in: [...userIds].map(oid) } }).select(`${USER_REF_FIELDS} department`).lean(),
    ProjectDepartment.find({ project: project._id })
      .select("department head review.status assignment.status assignment.startDate assignment.deadline workPlan.status workPlan.startDate workPlan.endDate workPlan.deliverables.task quotation")
      .populate("head", USER_REF_FIELDS)
      .lean(),
  ]);
  const userById = new Map(users.map((u: any) => [String(u._id), u]));
  const requestByDept = new Map((requests as any[]).map((r) => [String(r.department), r]));
  const order: Record<WorkerStatus, number> = { BLOCKED: 0, WORKING: 1, WAITING: 2, DONE: 3 };
  const seesHours = (uid: string) => scope.can.contributions || uid === scope.user.id;
  // Same rule as the contribution page (analytics.service pychardContribution), so a link never leads to an error.
  const opens = (uid: string, u: any) => uid === scope.user.id || (scope.can.contributions && (!scope.departments || seesDepartment(scope, u.department ? String(u.department) : null)));

  return depts.map((d: any): PychardProjectDepartment => {
    const id = String(d._id);
    const detail = seesDepartment(scope, id);
    const a = acc.get(id) ?? newDept();
    const req: any = requestByDept.get(id) ?? null;

    const workers: PychardWorker[] = [...a.workers].flatMap(([uid, w]) => {
      const u = userById.get(uid);
      // Someone who only logged time (no task here any more) isn't on the team; their hours are in `formerSeconds`.
      if (!u || (!w.open && !w.completed)) return [];
      const status: WorkerStatus = w.blocked ? "BLOCKED" : w.working ? "WORKING" : w.open ? "WAITING" : "DONE";
      return [{
        user: toUserRef(u)!, status, open: w.open, completed: w.completed, current: detail ? w.current : null,
        overdue: w.overdue, nextDue: isoMs(w.nextDue), loggedSeconds: seesHours(uid) ? Math.round(w.seconds) : null, timerRunning: w.running, canOpen: opens(uid, u),
      }];
    }).sort((x, y) => order[x.status] - order[y.status] || x.user.name.localeCompare(y.user.name));
    // Hours from people who still have a task elsewhere but none left here also count as "former".
    for (const w of a.workers.values()) if (!w.open && !w.completed) a.former += w.seconds;

    const item = (t: any): PychardPendingItem => ({
      id: String(t._id), taskNumber: t.taskNumber, title: t.title, owner: t.owner?.name ?? null, due: iso(t.dueDate),
      note: t.blocker?.isBlocked && t.blocker.reason ? t.blocker.reason : null,
    });
    const byDue = (x: any, y: any) => (ms(x.dueDate) ?? Infinity) - (ms(y.dueDate) ?? Infinity);
    const pending: PychardPending[] = [];

    // The department request itself, before any task exists.
    if (req) {
      const review = req.review?.status ?? "PENDING";
      const plan = req.workPlan?.status ?? null;
      const deptItem = (kind: PychardPendingKind, label: string, hint: string) => pending.push({ kind, label, hint, count: 1, items: [] });
      if (review === "PENDING") deptItem("DEPT_REVIEW", "Request not reviewed yet", "The Project Manager hasn't approved this department's part of the project yet.");
      else if (review === "APPROVED" && req.assignment?.status !== "ASSIGNED" && !plan) deptItem("DEPT_UNASSIGNED", "Approved, not assigned yet", "Approved, but no one has been assigned and there is no work plan yet.");
      if (plan === "DRAFT") deptItem("PLAN_DRAFT", "Work plan is a draft", "The Department Head hasn't submitted the work plan yet.");
      if (plan === "PENDING_PM_APPROVAL") deptItem("PLAN_APPROVAL", "Work plan waiting for approval", "Submitted by the Department Head; waiting for the Project Manager.");
      const undistributed = plan === "APPROVED" ? (req.workPlan?.deliverables ?? []).filter((x: any) => !x.task).length : 0;
      if (undistributed) pending.push({ kind: "DELIVERABLES", label: "Deliverables without a task", hint: `${undistributed} approved deliverable${undistributed === 1 ? "" : "s"} not yet turned into tasks.`, count: undistributed, items: [] });
    }
    for (const p of TASK_PENDING) {
      const list = a.pending.get(p.kind);
      if (!list?.length) continue;
      pending.push({ kind: p.kind, label: p.label, hint: null, count: list.length, items: detail ? [...list].sort(byDue).slice(0, MAX_ITEMS).map(item) : [] });
    }

    const assignStart = ms(req?.assignment?.startDate), assignEnd = ms(req?.assignment?.deadline);
    const planStart = ms(req?.workPlan?.startDate), planEnd = ms(req?.workPlan?.endDate);
    const plannedFrom: PychardDeptDetail["dates"]["plannedFrom"] = assignStart || assignEnd ? "ASSIGNMENT" : planStart || planEnd ? "PLAN" : a.minStart || a.maxDue ? "TASKS" : null;
    const [plannedStart, plannedEnd] = plannedFrom === "ASSIGNMENT" ? [assignStart, assignEnd] : plannedFrom === "PLAN" ? [planStart, planEnd] : [a.minStart, a.maxDue];

    const deliverables = (req?.workPlan?.deliverables ?? []) as any[];
    const head = toUserRef(req?.head) ?? toUserRef(d.head);
    const quotation = scope.can.financials && typeof req?.quotation?.amount === "number" ? { amount: req.quotation.amount, currency: req.quotation.currency } : null;

    const info: PychardDeptDetail = {
      head,
      request: req ? { review: req.review?.status ?? "PENDING", assigned: req.assignment?.status === "ASSIGNED", plan: req.workPlan?.status ?? null } : null,
      dates: {
        plannedStart: isoMs(plannedStart),
        plannedEnd: isoMs(plannedEnd),
        plannedFrom,
        firstWork: isoMs(a.firstWork),
        lastWork: isoMs(a.lastWork),
        completedOn: a.counted > 0 && a.open === 0 ? isoMs(a.maxCompleted) : null,
        expectedEnd: isoMs(a.maxOpenDue),
        nextDue: a.next ? { due: iso(a.next.dueDate)!, title: detail ? a.next.title : null, taskNumber: detail ? a.next.taskNumber : null } : null,
        lastActivity: isoMs(a.lastActivity),
      },
      time: {
        loggedSeconds: Math.round(a.logged),
        formerSeconds: Math.round(a.former),
        runningNow: a.runningNow,
        estimatedHours: a.estCount ? Math.round(a.est * 10) / 10 : null,
        remainingEstimateHours: a.estCount ? Math.round(a.estOpen * 10) / 10 : null,
        tasksWithEstimate: a.estCount,
        tasksCounted: a.counted,
      },
      byStatus: a.byStatus,
      completedLast7Days: a.completed7,
      checklist: a.checklist,
      deliverables: deliverables.length ? {
        total: deliverables.length,
        withTask: deliverables.filter((x) => x.task).length,
        done: deliverables.filter((x) => x.task && statusById.get(String(x.task)) === "COMPLETED").length,
      } : null,
      quotation,
      pending,
      detail,
    };
    return { id, name: d.name, color: d.color ?? "#6366f1", progress: byDept.get(id) ?? EMPTY, workers, info };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** Tasks in one stage (or `__unstaged`), for the stage detail panel. */
export async function pychardStageTasks(scope: PychardScope, id: string, stageKey: string): Promise<PychardStageTask[]> {
  const project = await loadProject(scope, id);
  const config = await resolveStages(project);
  const enabled = config.filter((s) => s.enabled && !s.terminal).map((s) => s.key);
  const filter = stageKey === "__unstaged"
    ? { project: project._id, $or: [{ stage: null }, { stage: { $nin: enabled } }] }
    : { project: project._id, stage: stageKey };
  const now = Date.now();
  const rows: any[] = await Task.find(filter).sort({ status: 1, dueDate: 1 }).limit(300)
    .select("taskNumber title status priority owner department dueDate blocker").populate("owner", USER_REF_FIELDS).populate("department", "name color").lean();
  return rows.map((t) => ({
    id: String(t._id),
    taskNumber: t.taskNumber,
    title: t.title,
    status: t.status as TaskStatus,
    priority: t.priority as TaskPriority,
    owner: toUserRef(t.owner),
    department: t.department?._id ? { id: String(t.department._id), name: t.department.name, color: t.department.color ?? "#6366f1" } : null,
    dueDate: iso(t.dueDate),
    isOverdue: !!t.dueDate && new Date(t.dueDate).getTime() < now && OPEN_TASK_STATUSES.includes(t.status),
    isBlocked: !!t.blocker?.isBlocked && OPEN_TASK_STATUSES.includes(t.status),
  }));
}

/**
 * Replaces a project's stage list: add, rename, reorder, disable, and set department suggestions.
 * Stages are never removed (tasks keep a valid key), the Completed stage stays last, and at least one
 * stage must take tasks. The save only applies if the project is unchanged since it was read.
 */
export async function updateProjectStages(scope: PychardScope, id: string, input: UpdateStagesInput): Promise<StageConfig[]> {
  if (!scope.can.manageStages || !managesProject(scope, id)) throw forbidden("Only the project's manager can configure its stages");
  const project = await loadProject(scope, id);
  if (project.isArchived) throw unprocessable("This project is archived. Unarchive it to change its stages.");
  const current = await resolveStages(project);

  const sentKeys = input.stages.map((s) => s.key).filter(Boolean) as string[];
  if (new Set(sentKeys).size !== sentKeys.length) throw unprocessable("A stage appears twice", { stages: "Duplicate stage" });
  const unknown = sentKeys.filter((k) => !current.some((c) => c.key === k));
  if (unknown.length) throw unprocessable("Unknown stage in the list. Reload and try again.", { stages: "Unknown stage" });
  const missing = current.filter((c) => !sentKeys.includes(c.key));
  if (missing.length) throw unprocessable(`Stages can't be removed, only disabled: ${missing.map((m) => m.name).join(", ")}`, { stages: "Disable a stage instead of removing it" });
  const names = input.stages.map((s) => s.name.toLowerCase());
  if (new Set(names).size !== names.length) throw unprocessable("Two stages have the same name", { stages: "Names must be unique" });

  const deptIds = [...new Set(input.stages.flatMap((s) => s.departments))];
  if (deptIds.length && (await Department.countDocuments({ _id: { $in: deptIds.map(oid) } })) !== deptIds.length) {
    throw unprocessable("A selected department no longer exists", { stages: "Unknown department" });
  }

  const next: StageConfig[] = input.stages.map((s) => {
    const was = s.key ? current.find((c) => c.key === s.key) : undefined;
    const terminal = !!was?.terminal;
    return {
      key: s.key || `S_${randomBytes(4).toString("hex").toUpperCase()}`,
      name: s.name,
      enabled: s.enabled,
      terminal,
      // A department suggests one stage at most, or "the stage for new Design tasks" would be ambiguous.
      departments: terminal ? [] : [...new Set(s.departments)],
    };
  });
  const seen = new Set<string>();
  for (const s of next) {
    for (const d of s.departments) {
      if (seen.has(d)) throw unprocessable("A department can suggest only one stage", { stages: "Department listed on two stages" });
      seen.add(d);
    }
  }
  // Completed is where the lifecycle ends, so it always stays last.
  const ordered = [...next.filter((s) => !s.terminal), ...next.filter((s) => s.terminal)];
  if (!ordered.some((s) => s.enabled && !s.terminal)) throw unprocessable("Keep at least one active stage that tasks can be placed in", { stages: "No active stage" });

  const res = await Project.updateOne(
    { _id: project._id, updatedAt: project.updatedAt },
    { $set: { stages: ordered.map((s) => ({ ...s, departments: s.departments.map(oid) })) } }
  );
  if (!res.matchedCount) throw conflict("This project was changed by someone else. Reload and try again.");
  await recordAudit({
    actorId: scope.user.id,
    action: "project.stages",
    entityType: "Project",
    entityId: project._id,
    summary: `Updated workflow stages of ${project.name}`,
    changes: { stages: { from: current.map((s) => `${s.name}${s.enabled ? "" : " (off)"}`), to: ordered.map((s) => `${s.name}${s.enabled ? "" : " (off)"}`) } },
  });
  return ordered;
}

