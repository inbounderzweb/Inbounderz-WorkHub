import "server-only";
import type { Types } from "mongoose";
import { Project, Task, TaskActivity, Ticket } from "@/models";
import type { LiveSignal } from "@/types/pychard";
import type { PychardScope } from "./scope";

/**
 * What changed since `since`, for one person. Live updates carry only these signals (project ids the person
 * can already see, and "workload changed"); the page then re-fetches through the normal, authorised APIs.
 * So the stream can never reveal more than those APIs would.
 *
 * Works on any number of app instances: it reads MongoDB, with no in-memory event bus to keep in sync.
 */
export async function liveSignals(scope: PychardScope, since: Date, only: Types.ObjectId | null): Promise<LiveSignal> {
  const projects = only ? [only] : scope.projectIds;
  const inProjects = projects ? { $in: projects } : { $ne: null };
  const after = { $gt: since };
  const [tasks, activity, changedProjects, tickets] = await Promise.all([
    Task.find({ project: inProjects, updatedAt: after }).distinct("project"),
    TaskActivity.find({ project: inProjects, createdAt: after }).distinct("project"),
    Project.find({ ...(projects ? { _id: { $in: projects } } : {}), updatedAt: after }).distinct("_id"),
    // Tickets count towards workload but belong to no project, so they only raise the workload signal.
    scope.can.workload && !only ? Ticket.exists({ updatedAt: after }) : Promise.resolve(null),
  ]);
  const ids = [...new Set([...tasks, ...activity, ...changedProjects].map(String))];
  return { projects: ids, workload: scope.can.workload && (ids.length > 0 || !!tickets), at: new Date().toISOString() };
}
