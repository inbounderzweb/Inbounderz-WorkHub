import "server-only";
import { addDays, differenceInCalendarDays } from "date-fns";
import { notFound } from "@/lib/api";
import { OPEN_TASK_STATUSES } from "@/lib/constants";
import { Milestone, Project, Task } from "@/models";
import type { ImpactRoot, PychardImpactDTO } from "@/types/pychard";
import { iso, toUserRef, USER_REF_FIELDS } from "../mappers";
import { assertProject, type PychardScope } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX_DEPTH = 50;

/**
 * Dependency impact, from the dependencies tasks already record ("B depends on A").
 *
 * A root is an open task that is overdue or has a reported blocker. Everything that depends on it, directly
 * or through other tasks, is affected, as are the milestones those tasks belong to. The project deadline is
 * threatened when an affected task, pushed back by the root's delay, would end after it.
 */
export async function dependencyImpact(scope: PychardScope, projectId: string): Promise<PychardImpactDTO> {
  assertProject(scope, projectId);
  const project: any = await Project.findById(projectId).select("endDate").lean();
  if (!project) throw notFound("Project not found");
  const tasks: any[] = await Task.find({ project: project._id, status: { $ne: "CANCELLED" } })
    .select("taskNumber title status dueDate dependencies milestone blocker owner").populate("owner", USER_REF_FIELDS).lean();
  const byId = new Map(tasks.map((t) => [String(t._id), t]));

  // Reverse edges: which tasks wait on each task.
  const dependents = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.dependencies ?? []) {
      const key = String(d);
      if (!byId.has(key)) continue;
      dependents.set(key, [...(dependents.get(key) ?? []), String(t._id)]);
    }
  }

  const now = new Date();
  const open = (t: any) => OPEN_TASK_STATUSES.includes(t.status);
  const roots = tasks.filter((t) => open(t) && ((t.dueDate && t.dueDate < now) || t.blocker?.isBlocked));
  const milestoneIds = new Set<string>();
  const result: ImpactRoot[] = [];

  for (const root of roots) {
    const affected = new Map<string, number>();
    const queue: [string, number][] = (dependents.get(String(root._id)) ?? []).map((id) => [id, 1]);
    while (queue.length) {
      const [id, depth] = queue.shift()!;
      if (affected.has(id) || id === String(root._id) || depth > MAX_DEPTH) continue;
      const t = byId.get(id);
      // Finished work can't be delayed any more, but what depends on it still can be reached through others.
      if (!t || !open(t)) continue;
      affected.set(id, depth);
      for (const next of dependents.get(id) ?? []) queue.push([next, depth + 1]);
    }
    const daysLate = root.dueDate && root.dueDate < now ? differenceInCalendarDays(now, root.dueDate) : null;
    const affectedTasks = [...affected.entries()].map(([id, depth]) => {
      const t = byId.get(id);
      return { id, taskNumber: t.taskNumber, title: t.title, dueDate: iso(t.dueDate), depth };
    }).sort((a, b) => a.depth - b.depth);
    const ms = new Set<string>([root, ...[...affected.keys()].map((id) => byId.get(id))].filter((t) => t?.milestone).map((t) => String(t.milestone)));
    ms.forEach((m) => milestoneIds.add(m));
    const threatensDeadline = !!project.endDate && [...affected.keys()].some((id) => {
      const due = byId.get(id)?.dueDate;
      return due && daysLate !== null && addDays(due, daysLate) > project.endDate;
    });
    result.push({
      task: { id: String(root._id), taskNumber: root.taskNumber, title: root.title, dueDate: iso(root.dueDate), owner: toUserRef(root.owner) },
      reason: root.blocker?.isBlocked ? "BLOCKED" : "OVERDUE",
      daysLate,
      affectedTasks,
      affectedMilestones: [...ms].map((id) => ({ id, title: "", dueDate: null })),
      threatensDeadline,
    });
  }

  const milestones = milestoneIds.size ? await Milestone.find({ _id: { $in: [...milestoneIds] } }).select("title dueDate").lean() : [];
  for (const r of result) {
    r.affectedMilestones = r.affectedMilestones
      .map((m) => milestones.find((x) => String(x._id) === m.id))
      .filter(Boolean)
      .map((m: any) => ({ id: String(m._id), title: m.title, dueDate: iso(m.dueDate) }));
  }
  result.sort((a, b) => b.affectedTasks.length - a.affectedTasks.length || (b.daysLate ?? 0) - (a.daysLate ?? 0));
  return { projectEndDate: iso(project.endDate), roots: result };
}
