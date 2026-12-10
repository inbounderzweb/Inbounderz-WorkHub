import "server-only";
import { endOfDay } from "date-fns";
import type { CurrentUser } from "@/lib/auth/current-user";
import { notFound } from "@/lib/api";
import { OPEN_TASK_STATUSES, TICKET_CLOSED_STATUSES, type TaskStatus } from "@/lib/constants";
import { Department, Project, Task, TaskActivity, Ticket } from "@/models";
import type { DepartmentProgress } from "@/types/department-progress";
import { accessContext, canManageProject, canViewProject } from "./access";
import { iso, toUserRef, USER_REF_FIELDS } from "./mappers";
import { oid } from "./scope";
import { HIDE_TIME_EDITS } from "./time-entry";

/* eslint-disable @typescript-eslint/no-explicit-any */

const UPDATES = 5;

/**
 * Each department's work on one project. Whoever runs or sells the project sees every department; everyone
 * else sees only their own, the same rule as the project description and messages.
 */
export async function departmentProgress(user: CurrentUser, projectId: string): Promise<DepartmentProgress[]> {
  const ctx = await accessContext(user);
  const project: any = await Project.findById(projectId).select("departments manager").lean();
  if (!project || !canViewProject(ctx, project)) throw notFound("Project not found");
  const seesAll = canManageProject(ctx, project._id) || ["SUPER_ADMIN", "PROJECT_MANAGER", "SALES_EXECUTIVE"].includes(user.role);
  const mine = new Set([...ctx.headed, ...ctx.led, ...(user.departmentId ? [user.departmentId] : [])]);

  const [tasks, tickets] = await Promise.all([
    Task.find({ project: project._id, department: { $ne: null } })
      .select("taskNumber title status department owner dueDate checklist blocker timer timeLog.seconds")
      .populate("owner", USER_REF_FIELDS).sort({ createdAt: 1 }).lean() as Promise<any[]>,
    Ticket.find({ project: project._id, status: { $nin: [...TICKET_CLOSED_STATUSES, "DRAFT"] } }).select("targetDepartment additionalDepartments").lean() as Promise<any[]>,
  ]);
  const ids = [...new Set([...(project.departments ?? []).map(String), ...tasks.map((t) => String(t.department))])].filter((id) => seesAll || mine.has(id));
  const departments: any[] = await Department.find({ _id: { $in: ids.map(oid) } }).select("name color head").populate("head", "name").sort({ name: 1 }).lean();
  const now = Date.now();

  return Promise.all(departments.map(async (d): Promise<DepartmentProgress> => {
    const id = String(d._id);
    const all = tasks.filter((t) => String(t.department) === id);
    const live = all.filter((t) => t.status !== "CANCELLED");
    const is = (...s: TaskStatus[]) => live.filter((t) => s.includes(t.status)).length;
    const overdue = (t: any) => !!t.dueDate && OPEN_TASK_STATUSES.includes(t.status) && endOfDay(new Date(t.dueDate)).getTime() < now;
    const blocked = (t: any) => !!t.blocker?.isBlocked && OPEN_TASK_STATUSES.includes(t.status);
    const seconds = (t: any) =>
      (t.timeLog ?? []).reduce((n: number, l: any) => n + (l.seconds ?? 0), 0) +
      (t.timer?.running && t.timer.startedAt ? Math.max(0, Math.round((now - new Date(t.timer.startedAt).getTime()) / 1000)) : 0);
    const checklist = (t: any) => ({ done: (t.checklist ?? []).filter((c: any) => c.done).length, total: (t.checklist ?? []).length });

    const counts = {
      total: live.length,
      completed: is("COMPLETED"),
      inProgress: is("IN_PROGRESS", "CHANGES_REQUESTED"),
      inReview: is("IN_REVIEW"),
      notStarted: is("BACKLOG", "TODO"),
      onHold: is("ON_HOLD"),
      overdue: live.filter(overdue).length,
      blocked: live.filter(blocked).length,
    };
    const state: DepartmentProgress["state"] = !counts.total ? "NO_TASKS"
      : counts.completed === counts.total ? "COMPLETED"
      : counts.overdue || counts.blocked ? "NEEDS_ATTENTION"
      : counts.notStarted === counts.total ? "NOT_STARTED"
      : "IN_PROGRESS";

    const rows: any[] = all.length
      ? await TaskActivity.find({ task: { $in: all.map((t) => t._id) }, ...HIDE_TIME_EDITS }).sort({ createdAt: -1 }).limit(UPDATES).populate("actor", "name").lean()
      : [];
    const numberOf = new Map(all.map((t) => [String(t._id), t.taskNumber]));

    return {
      id, name: d.name, color: d.color ?? "#16a34a", head: d.head?.name ?? null, state, counts,
      percent: counts.total ? Math.round((counts.completed / counts.total) * 100) : 0,
      checklist: live.reduce((a, t) => ({ done: a.done + checklist(t).done, total: a.total + checklist(t).total }), { done: 0, total: 0 }),
      loggedSeconds: all.reduce((n, t) => n + seconds(t), 0),
      openTickets: tickets.filter((t) => String(t.targetDepartment) === id || (t.additionalDepartments ?? []).some((x: any) => String(x) === id)).length,
      tasks: live.map((t) => ({
        id: String(t._id), number: t.taskNumber, title: t.title, status: t.status, owner: toUserRef(t.owner), dueDate: iso(t.dueDate),
        overdue: overdue(t), blockedReason: blocked(t) ? t.blocker.reason || "Blocked" : null, checklist: checklist(t), loggedSeconds: seconds(t),
      })),
      updates: rows.map((a) => ({ id: String(a._id), at: iso(a.createdAt)!, by: a.actor?.name ?? "Someone", message: a.message, taskId: String(a.task), taskNumber: numberOf.get(String(a.task)) ?? "" })),
    };
  }));
}
