import "server-only";
import type { Types } from "mongoose";
import { addDays, differenceInCalendarDays } from "date-fns";
import { notFound } from "@/lib/api";
import { OPEN_TASK_STATUSES, type ProjectStatus, type TaskPriority, TASK_PRIORITIES } from "@/lib/constants";
import type { PychardFilterInput } from "@/lib/validations/pychard";
import { Department, Milestone, Project, Task, TaskActivity, Ticket, User } from "@/models";
import type {
  PychardContributionDTO,
  PychardDeadline,
  PychardDepartmentDTO,
  PychardDepartmentRow,
  PychardOverviewDTO,
  PychardProgress,
  PychardProjectRow,
  ProjectHealth,
} from "@/types/pychard";
import { iso, toUserRef, USER_REF_FIELDS } from "../mappers";
import { progressGroups } from "../progress.service";
import { oid, type Filter } from "../scope";
import { HIDE_TIME_EDITS } from "../time-entry";
import { toActivityItems } from "./activity.service";
import { filteredProjectIds, rangeOf, requireCan, seesDepartment, type PychardScope } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const EMPTY: PychardProgress = { total: 0, completed: 0, inProgress: 0, pending: 0, cancelled: 0, overdue: 0, blocked: 0, percent: 0 };
const OPEN_PROJECT: ProjectStatus[] = ["PLANNING", "ACTIVE", "ON_HOLD"];
/** How far "time used" may run ahead of "work done" before a project counts as at risk, in percentage points. */
const SCHEDULE_SLACK = 25;
const DEADLINE_WINDOW_DAYS = 14;

/**
 * Health, with the reason for every label:
 *   Done        the project is closed.
 *   Delayed     still open after its deadline.
 *   At risk     open with overdue or blocked tasks, or more than 25 points more of its time used than its work done.
 *   Not started no tasks yet.
 *   On track    none of the above.
 */
export function healthOf(p: { status: string; startDate?: Date | null; endDate?: Date | null }, progress: PychardProgress, now = new Date()): { health: ProjectHealth; reasons: string[] } {
  if (p.status === "COMPLETED") return { health: "DONE", reasons: ["Closed"] };
  if (p.status === "CANCELLED") return { health: "CANCELLED", reasons: ["Cancelled"] };
  const reasons: string[] = [];
  const open = OPEN_PROJECT.includes(p.status as ProjectStatus);
  if (open && p.endDate && p.endDate < now) {
    reasons.push(`Deadline passed ${differenceInCalendarDays(now, p.endDate)} day(s) ago`);
  }
  if (progress.overdue) reasons.push(`${progress.overdue} overdue task(s)`);
  if (progress.blocked) reasons.push(`${progress.blocked} blocked task(s)`);
  if (open && p.startDate && p.endDate && p.endDate > p.startDate && now > p.startDate && progress.total) {
    const used = Math.min(100, Math.round(((now.getTime() - p.startDate.getTime()) / (p.endDate.getTime() - p.startDate.getTime())) * 100));
    if (used - progress.percent > SCHEDULE_SLACK) reasons.push(`${used}% of the schedule used, ${progress.percent}% of the work done`);
  }
  if (open && p.endDate && p.endDate < now) return { health: "DELAYED", reasons };
  if (reasons.length) return { health: "AT_RISK", reasons };
  if (!progress.total) return { health: "NOT_STARTED", reasons: ["No tasks yet"] };
  return { health: "ON_TRACK", reasons: ["No overdue or blocked tasks; on schedule"] };
}

export function toProjectRow(scope: PychardScope, p: any, progress: PychardProgress | undefined): PychardProjectRow {
  const pr = progress ?? EMPTY;
  const { health, reasons } = healthOf(p, pr);
  return {
    id: String(p._id),
    code: p.code,
    name: p.name,
    status: p.status as ProjectStatus,
    manager: toUserRef(p.manager),
    startDate: iso(p.startDate),
    endDate: iso(p.endDate),
    progress: pr,
    health,
    reasons,
    budget: scope.can.financials ? p.budget ?? null : null,
    currency: p.currency ?? "INR",
  };
}

const HEALTH_ORDER: Record<ProjectHealth, number> = { DELAYED: 0, AT_RISK: 1, ON_TRACK: 2, NOT_STARTED: 3, DONE: 4, CANCELLED: 5 };

function sumProgress(list: PychardProgress[]): PychardProgress {
  const t = list.reduce((a, p) => ({ ...a, total: a.total + p.total, completed: a.completed + p.completed, inProgress: a.inProgress + p.inProgress, pending: a.pending + p.pending, cancelled: a.cancelled + p.cancelled, overdue: a.overdue + p.overdue, blocked: a.blocked + p.blocked }), { ...EMPTY });
  const d = t.total - t.cancelled;
  return { ...t, percent: d > 0 ? Math.round((t.completed / d) * 100) : 0 };
}

async function deadlines(projectIds: Types.ObjectId[], extra: Filter = {}, includeProjects = true): Promise<PychardDeadline[]> {
  const now = new Date();
  const until = addDays(now, DEADLINE_WINDOW_DAYS);
  const due = { $gte: now, $lte: until };
  const [tasks, milestones, projects] = await Promise.all([
    Task.find({ project: { $in: projectIds }, status: { $in: OPEN_TASK_STATUSES }, dueDate: due, ...extra })
      .sort({ dueDate: 1 }).limit(30).select("taskNumber title dueDate project owner").populate("project", "code name").populate("owner", USER_REF_FIELDS).lean(),
    Object.keys(extra).length ? Promise.resolve([]) : Milestone.find({ project: { $in: projectIds }, status: { $ne: "COMPLETED" }, dueDate: due }).sort({ dueDate: 1 }).limit(15).populate("project", "code name").lean(),
    includeProjects && !Object.keys(extra).length ? Project.find({ _id: { $in: projectIds }, status: { $in: OPEN_PROJECT }, endDate: due }).sort({ endDate: 1 }).limit(15).select("code name endDate").lean() : Promise.resolve([]),
  ]);
  const ref = (p: any) => (p?._id ? { id: String(p._id), code: p.code, name: p.name } : null);
  return [
    ...tasks.map((t: any): PychardDeadline => ({ kind: "TASK", id: String(t._id), title: `${t.taskNumber} · ${t.title}`, project: ref(t.project), due: iso(t.dueDate)!, owner: toUserRef(t.owner) })),
    ...milestones.map((m: any): PychardDeadline => ({ kind: "MILESTONE", id: String(m._id), title: m.title, project: ref(m.project), due: iso(m.dueDate)!, owner: null })),
    ...projects.map((p: any): PychardDeadline => ({ kind: "PROJECT", id: String(p._id), title: `${p.name} deadline`, project: ref(p), due: iso(p.endDate)!, owner: null })),
  ].sort((a, b) => a.due.localeCompare(b.due)).slice(0, 30);
}

/** Departments a person may see, as rows of the progress formula over the given projects. */
async function departmentRows(scope: PychardScope, projectIds: Types.ObjectId[], range: { from: Date; to: Date }, only?: string): Promise<PychardDepartmentRow[]> {
  const match: Filter = { project: { $in: projectIds }, department: only ? oid(only) : { $ne: null } };
  const [groups, completed, people] = await Promise.all([
    progressGroups(match, "department"),
    Task.aggregate([{ $match: { ...match, status: "COMPLETED", completedAt: { $gte: range.from, $lte: range.to } } }, { $group: { _id: "$department", n: { $sum: 1 } } }]),
    Task.aggregate([{ $match: { ...match, owner: { $ne: null } } }, { $group: { _id: "$department", people: { $addToSet: "$owner" } } }]),
  ]);
  const ids = [...groups.keys()].filter((id) => seesDepartment(scope, id));
  const depts = await Department.find({ _id: { $in: ids.map(oid) } }).select("name color").lean();
  return depts
    .map((d: any) => ({
      id: String(d._id),
      name: d.name,
      color: d.color ?? "#6366f1",
      progress: groups.get(String(d._id)) ?? EMPTY,
      completedInRange: completed.find((c) => String(c._id) === String(d._id))?.n ?? 0,
      people: people.find((c) => String(c._id) === String(d._id))?.people.length ?? 0,
    }))
    .sort((a, b) => b.progress.total - a.progress.total);
}

export async function pychardOverview(scope: PychardScope, f: PychardFilterInput): Promise<PychardOverviewDTO> {
  const range = rangeOf(f);
  const ids = await filteredProjectIds(scope, f);
  const [projects, groups, departments, upcoming] = await Promise.all([
    Project.find({ _id: { $in: ids } }).select("code name status startDate endDate budget currency manager").populate("manager", USER_REF_FIELDS).lean(),
    progressGroups({ project: { $in: ids } }, "project"),
    departmentRows(scope, ids, range, f.department || undefined),
    deadlines(ids),
  ]);
  const rows = projects.map((p) => toProjectRow(scope, p, groups.get(String(p._id)))).sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health] || a.name.localeCompare(b.name));

  // Filter choices: only projects and departments the person could see anyway.
  const visible = scope.projectIds ? { _id: { $in: scope.projectIds } } : {};
  const [choices, deptChoices] = await Promise.all([
    Project.find({ ...visible, isArchived: { $ne: true } }).select("code name").sort({ name: 1 }).limit(500).lean(),
    Department.find(scope.departments ? { _id: { $in: [...scope.departments].map(oid) } } : {}).select("name").sort({ name: 1 }).lean(),
  ]);

  return {
    range: range.label,
    totals: {
      projects: rows.length,
      active: rows.filter((r) => r.status === "ACTIVE").length,
      completed: rows.filter((r) => r.status === "COMPLETED").length,
      delayed: rows.filter((r) => r.health === "DELAYED").length,
      atRisk: rows.filter((r) => r.health === "AT_RISK").length,
    },
    progress: sumProgress(rows.map((r) => r.progress)),
    projects: rows.slice(0, 200),
    departments,
    deadlines: upcoming,
    filters: {
      projects: choices.map((p) => ({ id: String(p._id), code: p.code, name: p.name })),
      departments: deptChoices.map((d) => ({ id: String(d._id), name: d.name })),
    },
    can: scope.can,
  };
}

const weekKey = { $dateToString: { format: "%G-W%V", date: "$completedAt" } };

export async function pychardDepartment(scope: PychardScope, id: string, f: PychardFilterInput): Promise<PychardDepartmentDTO> {
  if (!seesDepartment(scope, id)) throw notFound("Department not found");
  const dept: any = await Department.findById(id).select("name color head").populate("head", USER_REF_FIELDS).lean();
  if (!dept) throw notFound("Department not found");
  const range = rangeOf(f);
  const ids = await filteredProjectIds(scope, { ...f, department: "" });
  const match: Filter = { project: { $in: ids }, department: oid(id) };

  const [all, byProject, completedInRange, weekly, upcoming] = await Promise.all([
    progressGroups(match, "department"),
    progressGroups(match, "project"),
    Task.countDocuments({ ...match, status: "COMPLETED", completedAt: { $gte: range.from, $lte: range.to } }),
    Task.aggregate([{ $match: { ...match, status: "COMPLETED", completedAt: { $gte: range.from, $lte: range.to } } }, { $group: { _id: weekKey, n: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    deadlines(ids, { department: oid(id) }),
  ]);
  const projects = await Project.find({ _id: { $in: [...byProject.keys()].map(oid) } }).select("code name").lean();

  let people: PychardDepartmentDTO["people"] = [];
  if (scope.can.contributions) {
    const users: any[] = await User.find({ department: oid(id), status: "ACTIVE" }).select(`${USER_REF_FIELDS} designation`).sort({ name: 1 }).limit(300).lean();
    const uids = users.map((u) => u._id);
    const now = new Date();
    const [open, done] = await Promise.all([
      Task.aggregate([{ $match: { project: { $in: ids }, owner: { $in: uids }, status: { $in: OPEN_TASK_STATUSES } } }, { $group: { _id: "$owner", open: { $sum: 1 }, overdue: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", now] }] }, 1, 0] } } } }]),
      Task.aggregate([
        { $match: { project: { $in: ids }, owner: { $in: uids }, status: "COMPLETED", completedAt: { $gte: range.from, $lte: range.to } } },
        { $group: { _id: "$owner", n: { $sum: 1 }, withDue: { $sum: { $cond: [{ $ne: ["$dueDate", null] }, 1, 0] } }, onTime: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lte: ["$completedAt", "$dueDate"] }] }, 1, 0] } } } },
      ]),
    ]);
    people = users.map((u) => {
      const o = open.find((r) => String(r._id) === String(u._id));
      const d = done.find((r) => String(r._id) === String(u._id));
      return { user: { ...toUserRef(u)!, designation: u.designation ?? "" }, open: o?.open ?? 0, overdue: o?.overdue ?? 0, completedInRange: d?.n ?? 0, onTime: d?.onTime ?? 0, withDueDate: d?.withDue ?? 0 };
    });
  }

  return {
    department: { id, name: dept.name, color: dept.color ?? "#6366f1", head: toUserRef(dept.head) },
    progress: all.get(id) ?? EMPTY,
    completedInRange,
    byProject: projects.map((p) => ({ id: String(p._id), code: p.code, name: p.name, progress: byProject.get(String(p._id)) ?? EMPTY })).sort((a, b) => b.progress.total - a.progress.total),
    weekly: weekly.map((w: any) => ({ week: w._id, completed: w.n })),
    deadlines: upcoming,
    people,
    range: range.label,
    can: scope.can,
  };
}

/**
 * One person's verified contribution. No combined score: each figure is shown with its own definition so
 * a reader can see exactly what it counts. Everything is limited to projects the viewer can see.
 */
export async function pychardContribution(scope: PychardScope, userId: string, f: PychardFilterInput): Promise<PychardContributionDTO> {
  const self = userId === scope.user.id;
  if (!self) requireCan(scope, "contributions", "You can't view other people's contributions");
  const person: any = await User.findById(userId).select(`${USER_REF_FIELDS} designation department`).populate("department", "name").lean();
  if (!person) throw notFound("Employee not found");
  const deptId = person.department?._id ? String(person.department._id) : null;
  // Outside your departments, the person doesn't exist as far as this view is concerned.
  if (!self && scope.departments && !seesDepartment(scope, deptId)) throw notFound("Employee not found");

  const range = rangeOf(f);
  const ids = await filteredProjectIds(scope, { ...f, employee: "" });
  const me = oid(userId);
  const owned: Filter = { project: { $in: ids }, owner: me };
  const inRange: Filter = { status: "COMPLETED", completedAt: { $gte: range.from, $lte: range.to } };
  const now = new Date();

  const [openRows, done, ownedIds, collaborations, ticketsDone, ticketsApproved, weekly, projectRows, blockers] = await Promise.all([
    Task.aggregate([{ $match: { ...owned, status: { $in: OPEN_TASK_STATUSES } } }, { $group: {
      _id: null,
      open: { $sum: 1 },
      inProgress: { $sum: { $cond: [{ $in: ["$status", ["IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED"]] }, 1, 0] } },
      pending: { $sum: { $cond: [{ $in: ["$status", ["BACKLOG", "TODO", "ON_HOLD"]] }, 1, 0] } },
      overdue: { $sum: { $cond: [{ $and: [{ $ne: ["$dueDate", null] }, { $lt: ["$dueDate", now] }] }, 1, 0] } },
      blocked: { $sum: { $cond: [{ $eq: ["$blocker.isBlocked", true] }, 1, 0] } },
    } }]),
    Task.find({ ...owned, ...inRange }).select("priority dueDate completedAt approvedBy approvalRequired estimatedHours actualHours").lean(),
    Task.find(owned).distinct("_id"),
    Task.countDocuments({ project: { $in: ids }, collaborators: me, ...inRange }),
    Ticket.countDocuments({ assignee: me, ...inRange }),
    Ticket.countDocuments({ assignee: me, ...inRange, reviewStatus: "APPROVED" }),
    Task.aggregate([{ $match: { ...owned, ...inRange } }, { $group: { _id: weekKey, n: { $sum: 1 }, hours: { $sum: { $ifNull: ["$actualHours", 0] } } } }, { $sort: { _id: 1 } }]),
    Task.aggregate([{ $match: owned }, { $group: { _id: "$project", open: { $sum: { $cond: [{ $in: ["$status", OPEN_TASK_STATUSES] }, 1, 0] } }, completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } } } }]),
    TaskActivity.countDocuments({ actor: me, project: { $in: ids }, action: "BLOCKER_REPORTED", createdAt: { $gte: range.from, $lte: range.to } }),
  ]);
  // Revisions and reopenings are counted on the person's own tasks, whoever recorded them.
  const [changesRequested, reopened] = await Promise.all([
    TaskActivity.countDocuments({ task: { $in: ownedIds }, action: "CHANGES_REQUESTED", createdAt: { $gte: range.from, $lte: range.to } }),
    TaskActivity.countDocuments({ task: { $in: ownedIds }, action: "REOPENED", createdAt: { $gte: range.from, $lte: range.to } }),
  ]);

  const byPriority = Object.fromEntries(TASK_PRIORITIES.map((p) => [p, 0])) as Record<TaskPriority, number>;
  let withDueDate = 0, onTime = 0, verified = 0, unreviewed = 0, estimatedHours = 0;
  const effort = { tasks: 0, estimatedHours: 0, actualHours: 0 };
  for (const t of done as any[]) {
    byPriority[t.priority as TaskPriority] = (byPriority[t.priority as TaskPriority] ?? 0) + 1;
    if (t.dueDate) { withDueDate++; if (t.completedAt <= t.dueDate) onTime++; }
    if (t.approvedBy && String(t.approvedBy) !== userId) verified++;
    else if (t.approvalRequired === false) unreviewed++;
    estimatedHours += t.estimatedHours ?? 0;
    if ((t.estimatedHours ?? 0) > 0 && (t.actualHours ?? 0) > 0) {
      effort.tasks++;
      effort.estimatedHours += t.estimatedHours;
      effort.actualHours += t.actualHours;
    }
  }
  const round = (n: number) => Math.round(n * 10) / 10;

  const projects = await Project.find({ _id: { $in: projectRows.map((r: any) => r._id) } }).select("code name").lean();
  const recent = await TaskActivity.find({ actor: me, project: { $in: ids }, createdAt: { $gte: range.from, $lte: range.to }, ...HIDE_TIME_EDITS })
    .sort({ createdAt: -1 }).limit(30).populate("actor", USER_REF_FIELDS).populate("task", "taskNumber title department").populate("project", "code name").lean();
  const o: any = openRows[0] ?? {};

  return {
    person: { ...toUserRef(person)!, designation: person.designation ?? "", department: deptId ? { id: deptId, name: person.department.name } : null },
    range: range.label,
    now: { open: o.open ?? 0, inProgress: o.inProgress ?? 0, pending: o.pending ?? 0, overdue: o.overdue ?? 0, blocked: o.blocked ?? 0 },
    completed: {
      total: done.length,
      verified,
      unreviewed,
      withDueDate,
      onTime,
      byPriority,
      estimatedHours: round(estimatedHours),
      effort: { tasks: effort.tasks, estimatedHours: round(effort.estimatedHours), actualHours: round(effort.actualHours) },
    },
    quality: { changesRequested, reopened, blockersReported: blockers },
    collaborations,
    tickets: { completed: ticketsDone, approved: ticketsApproved },
    weekly: weekly.map((w: any) => ({ week: w._id, completed: w.n, hours: round(w.hours) })),
    projects: projects.map((p) => {
      const r: any = projectRows.find((x: any) => String(x._id) === String(p._id));
      return { id: String(p._id), code: p.code, name: p.name, open: r?.open ?? 0, completed: r?.completed ?? 0 };
    }),
    activity: await toActivityItems(recent, []),
  };
}

