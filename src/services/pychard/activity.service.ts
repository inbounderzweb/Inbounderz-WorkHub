import "server-only";
import type { z } from "zod";
import { paginate } from "@/lib/api";
import { humanize } from "@/lib/constants";
import type { ACTIVITY_KINDS, pychardActivitySchema } from "@/lib/validations/pychard";
import { AuditLog, Department, Project, Task, TaskActivity } from "@/models";
import type { Paginated } from "@/types/dto";
import type { PychardActivityItem } from "@/types/pychard";
import { iso, toUserRef, USER_REF_FIELDS } from "../mappers";
import { oid, type Filter } from "../scope";
import { HIDE_TIME_EDITS } from "../time-entry";
import { assertProject, rangeOf, requireCan, type PychardScope } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Kind = (typeof ACTIVITY_KINDS)[number];

/** Which task actions each feed filter shows. "completed" also matches a status change to Completed. */
const KIND_ACTIONS: Record<Exclude<Kind, "all" | "project">, Filter> = {
  created: { action: { $in: ["CREATED", "SUBTASK_ADDED"] } },
  assigned: { action: { $in: ["ASSIGNED", "COLLABORATOR_ADDED", "COLLABORATOR_REMOVED"] } },
  status: { action: "STATUS_CHANGED" },
  completed: { $or: [{ action: "APPROVED" }, { action: "STATUS_CHANGED", to: "COMPLETED" }] },
  reopened: { action: "REOPENED" },
  review: { action: { $in: ["SUBMITTED_FOR_REVIEW", "APPROVED", "CHANGES_REQUESTED", "WORK_APPROVAL_REQUESTED", "WORK_APPROVED", "WORK_CHANGES_REQUESTED"] } },
  blocker: { action: { $in: ["BLOCKER_REPORTED", "BLOCKER_CLEARED"] } },
  comment: { action: "COMMENTED" },
};

/** Task activity rows (populated with actor, task and project) and project audit rows, as feed items. */
export async function toActivityItems(tasks: any[], audits: any[]): Promise<PychardActivityItem[]> {
  const deptIds = [...new Set(tasks.map((t) => t.task?.department).filter(Boolean).map(String))];
  const depts = deptIds.length ? await Department.find({ _id: { $in: deptIds.map(oid) } }).select("name").lean() : [];
  const deptOf = (id: unknown) => {
    const d = id ? depts.find((x) => String(x._id) === String(id)) : null;
    return d ? { id: String(d._id), name: d.name } : null;
  };
  const projectRef = (p: any) => (p?._id ? { id: String(p._id), code: p.code, name: p.name } : null);
  return [
    ...tasks.map((a): PychardActivityItem => ({
      id: String(a._id),
      source: "TASK",
      action: a.action,
      description: a.message || humanize(a.action),
      actor: toUserRef(a.actor),
      project: projectRef(a.project),
      department: deptOf(a.task?.department),
      entity: { type: "Task", id: String(a.task?._id ?? a.task), label: a.task?.taskNumber ? `${a.task.taskNumber} · ${a.task.title}` : "Task" },
      createdAt: iso(a.createdAt)!,
    })),
    ...audits.map((a): PychardActivityItem => ({
      id: String(a._id),
      source: "PROJECT",
      action: a.action,
      description: a.summary || humanize(a.action),
      actor: toUserRef(a.actor),
      project: projectRef(a.project),
      department: null,
      entity: { type: "Project", id: String(a.entityId), label: a.project?.name ?? "Project" },
      createdAt: iso(a.createdAt)!,
    })),
  ].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
}

/**
 * The feed: task events and project-level events in projects the person can see, newest first.
 * Every item names its actor, project, department (when it has one), event, description, time and entity.
 */
export async function pychardActivity(scope: PychardScope, q: z.output<typeof pychardActivitySchema>): Promise<Paginated<PychardActivityItem>> {
  requireCan(scope, "activity");
  if (q.project) assertProject(scope, q.project);
  const range = rangeOf(q);
  const projects = q.project ? [oid(q.project)] : scope.projectIds;
  const when = { createdAt: { $gte: range.from, $lte: range.to } };
  const take = q.page * q.pageSize;

  const taskFilter: Filter = { ...when, ...HIDE_TIME_EDITS, project: projects ? { $in: projects } : { $ne: null } };
  if (q.kind !== "all" && q.kind !== "project") Object.assign(taskFilter, KIND_ACTIONS[q.kind]);
  if (q.department) taskFilter.task = { $in: await Task.find({ department: oid(q.department), ...(projects ? { project: { $in: projects } } : {}) }).distinct("_id") };
  const withTasks = q.kind !== "project";
  // Project-level events carry no department, so a department filter leaves them out.
  const withProjects = (q.kind === "all" || q.kind === "project") && !q.department;
  const auditFilter: Filter = { ...when, entityType: "Project", ...(projects ? { entityId: { $in: projects } } : {}) };

  const [tasks, audits, taskTotal, auditTotal] = await Promise.all([
    withTasks
      ? TaskActivity.find(taskFilter).sort({ createdAt: -1 }).limit(take).populate("actor", USER_REF_FIELDS).populate("task", "taskNumber title department").populate("project", "code name").lean()
      : Promise.resolve([]),
    withProjects ? AuditLog.find(auditFilter).sort({ createdAt: -1 }).limit(take).populate("actor", USER_REF_FIELDS).lean() : Promise.resolve([]),
    withTasks ? TaskActivity.countDocuments(taskFilter) : Promise.resolve(0),
    withProjects ? AuditLog.countDocuments(auditFilter) : Promise.resolve(0),
  ]);
  // Audit rows store the project id only; attach the project for display.
  const auditProjects = audits.length ? await Project.find({ _id: { $in: audits.map((a: any) => a.entityId) } }).select("code name").lean() : [];
  const withProject = audits.map((a: any) => ({ ...a, project: auditProjects.find((p) => String(p._id) === String(a.entityId)) ?? null }));

  const items = (await toActivityItems(tasks, withProject)).slice((q.page - 1) * q.pageSize, take);
  return paginate(items, taskTotal + auditTotal, q.page, q.pageSize);
}
