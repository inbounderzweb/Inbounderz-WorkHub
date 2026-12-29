import "server-only";
import type { Types } from "mongoose";
import { differenceInCalendarDays } from "date-fns";
import type { PychardTimeInput } from "@/lib/validations/pychard";
import { Client, Department, Project, Task, Ticket, User } from "@/models";
import type { PychardTimeDTO } from "@/types/pychard";
import { toUserRef, USER_REF_FIELDS } from "../mappers";
import { oid, type Filter } from "../scope";
import { filteredProjectIds, rangeOf, type PychardScope } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Days in a range up to which the trend is drawn per day; longer ranges are drawn per week. */
const DAILY_UP_TO = 45;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * Every timed session on one kind of work item, as rows of { item, project, department, user, at, seconds, kind }.
 * A session is the timer's closed sessions plus hand-typed entries (both in `timeLog`), and a timer running now
 * counts up to `now`. A session belongs to the day it started on.
 */
function sessionsPipeline(match: Filter, deptField: "$department" | "$targetDepartment", kind: "TASK" | "TICKET", now: Date, window: { from: Date; to: Date } | null, user: Types.ObjectId | null): any[] {
  const running = {
    $cond: [
      { $and: [{ $eq: ["$timer.running", true] }, { $ne: ["$timer.startedAt", null] }, { $ne: ["$timer.by", null] }] },
      [{ user: "$timer.by", startedAt: "$timer.startedAt", seconds: { $max: [0, { $divide: [{ $subtract: [now, "$timer.startedAt"] }, 1000] }] }, live: true }],
      [],
    ],
  };
  const sessionMatch: Filter = {};
  if (window) sessionMatch["s.startedAt"] = { $gte: window.from, $lte: window.to };
  if (user) sessionMatch["s.user"] = user;
  return [
    { $match: match },
    {
      $project: {
        project: 1,
        department: deptField,
        kind: kind === "TICKET" ? { $literal: "TICKET" } : { $cond: [{ $eq: [{ $type: "$recurringService" }, "objectId"] }, "MONTHLY", { $cond: [{ $eq: ["$quickWork", true] }, "QUICK", "ONE_TIME"] }] },
        s: { $concatArrays: [{ $map: { input: { $ifNull: ["$timeLog", []] }, as: "l", in: { user: "$$l.user", startedAt: "$$l.startedAt", seconds: { $ifNull: ["$$l.seconds", 0] }, live: false } } }, running] },
      },
    },
    { $unwind: "$s" },
    { $match: { "s.seconds": { $gt: 0 }, ...sessionMatch } },
  ];
}

function facets(trendFormat: string) {
  const sum = { $sum: "$s.seconds" };
  return {
    $facet: {
      total: [{ $group: { _id: null, seconds: sum, entries: { $sum: 1 }, people: { $addToSet: "$s.user" }, items: { $addToSet: "$_id" }, live: { $sum: { $cond: ["$s.live", 1, 0] } } } }],
      byProject: [{ $group: { _id: "$project", seconds: sum, people: { $addToSet: "$s.user" }, items: { $addToSet: "$_id" } } }],
      byDepartment: [{ $group: { _id: "$department", seconds: sum, people: { $addToSet: "$s.user" } } }],
      byUser: [{ $group: { _id: "$s.user", seconds: sum, projects: { $addToSet: "$project" } } }],
      byKind: [{ $group: { _id: "$kind", seconds: sum } }],
      trend: [{ $group: { _id: { $dateToString: { format: trendFormat, date: "$s.startedAt", timezone: TZ } }, seconds: sum } }],
    },
  };
}

type Row = { _id: any; seconds: number; people?: any[]; items?: any[]; projects?: any[] };

/** Adds the rows of one facet from tasks and tickets together, keyed by `_id`. */
function merge(a: Row[] = [], b: Row[] = []) {
  const out = new Map<string, { id: any; seconds: number; people: Set<string>; items: number; projects: Set<string> }>();
  for (const r of [...a, ...b]) {
    const key = r._id == null ? "" : String(r._id);
    const m = out.get(key) ?? { id: r._id, seconds: 0, people: new Set<string>(), items: 0, projects: new Set<string>() };
    m.seconds += r.seconds ?? 0;
    for (const p of r.people ?? []) m.people.add(String(p));
    for (const p of r.projects ?? []) if (p) m.projects.add(String(p));
    m.items += r.items?.length ?? 0;
    out.set(key, m);
  }
  return [...out.values()].sort((x, y) => y.seconds - x.seconds);
}

const secs = (n: number) => Math.round(n);

/**
 * Time spent, from the work timer and hand-typed entries on tasks and tickets, within the dashboard filters and
 * only on projects (and departments) the viewer can see. Grouped by project, department, employee, client, work
 * type and day/week. Per-person hours follow the same rule as elsewhere in Pychard: everyone's with the
 * contributions permission, otherwise only the viewer's own.
 */
export async function pychardTime(scope: PychardScope, f: PychardTimeInput): Promise<PychardTimeDTO> {
  const range = rangeOf(f);
  const allTime = f.period === "all";
  const window = allTime ? null : { from: range.from, to: range.to };
  const ids = await filteredProjectIds(scope, f);
  const now = new Date();
  const user = f.employee ? oid(f.employee) : null;

  // Departments: the filter, and never outside the viewer's departments.
  const deptIn: Types.ObjectId[] | null = f.department ? [oid(f.department)] : scope.departments ? [...scope.departments].map(oid) : null;
  const taskMatch: Filter = { project: { $in: ids }, ...(deptIn ? { department: { $in: deptIn } } : {}) };
  const ticketMatch: Filter = { project: { $in: ids }, ...(deptIn ? { targetDepartment: { $in: deptIn } } : {}) };

  const days = allTime ? Infinity : differenceInCalendarDays(range.to, range.from) + 1;
  const unit: "day" | "week" | "month" = allTime ? "month" : days <= DAILY_UP_TO ? "day" : "week";
  const format = unit === "day" ? "%Y-%m-%d" : unit === "week" ? "%G-W%V" : "%Y-%m";

  const [[t], [k]] = await Promise.all([
    Task.aggregate([...sessionsPipeline(taskMatch, "$department", "TASK", now, window, user), facets(format)]),
    Ticket.aggregate([...sessionsPipeline(ticketMatch, "$targetDepartment", "TICKET", now, window, user), facets(format)]),
  ]);

  const total = merge(t?.total, k?.total)[0];
  const byProject = merge(t?.byProject, k?.byProject);
  const byDepartment = merge(t?.byDepartment, k?.byDepartment);
  const byUser = merge(t?.byUser, k?.byUser);
  const byKind = merge(t?.byKind, k?.byKind);
  const trend = merge(t?.trend, k?.trend).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const runningNow = (t?.total?.[0]?.live ?? 0) + (k?.total?.[0]?.live ?? 0);

  const [projects, departments, users] = await Promise.all([
    Project.find({ _id: { $in: byProject.map((r) => r.id).filter(Boolean) } }).select("code name clientRef client").lean(),
    Department.find({ _id: { $in: byDepartment.map((r) => r.id).filter(Boolean) } }).select("name color").lean(),
    User.find({ _id: { $in: byUser.map((r) => r.id).filter(Boolean) } }).select(`${USER_REF_FIELDS} department`).populate("department", "name").lean(),
  ]);
  const clientIds = [...new Set(projects.map((p: any) => (p.clientRef ? String(p.clientRef) : "")).filter(Boolean))];
  const clients = await Client.find({ _id: { $in: clientIds.map(oid) } }).select("name").lean();
  const projectById = new Map(projects.map((p: any) => [String(p._id), p]));
  const clientName = new Map(clients.map((c: any) => [String(c._id), c.name as string]));

  // Client: the linked client record, else the project's old free-text client name.
  const byClient = new Map<string, { id: string | null; name: string; seconds: number; projects: number }>();
  for (const r of byProject) {
    const p: any = projectById.get(String(r.id));
    if (!p) continue;
    const id = p.clientRef ? String(p.clientRef) : null;
    const name = (id && clientName.get(id)) || p.client || "No client";
    const key = id ?? `name:${name}`;
    const c = byClient.get(key) ?? { id, name, seconds: 0, projects: 0 };
    c.seconds += r.seconds;
    c.projects += 1;
    byClient.set(key, c);
  }

  const seesEveryone = scope.can.contributions;
  const userById = new Map(users.map((u: any) => [String(u._id), u]));
  const people = byUser.filter((r) => seesEveryone || String(r.id) === scope.user.id);
  const othersSeconds = seesEveryone ? 0 : byUser.filter((r) => String(r.id) !== scope.user.id).reduce((a, r) => a + r.seconds, 0);
  const kind = (key: string) => secs(byKind.find((r) => r.id === key)?.seconds ?? 0);

  return {
    range: range.label,
    period: allTime ? "all" : "range",
    totalSeconds: secs(total?.seconds ?? 0),
    entries: (t?.total?.[0]?.entries ?? 0) + (k?.total?.[0]?.entries ?? 0),
    people: total?.people.size ?? 0,
    runningNow,
    byKind: { oneTime: kind("ONE_TIME"), monthly: kind("MONTHLY"), quick: kind("QUICK"), tickets: kind("TICKET") },
    byProject: byProject.flatMap((r) => {
      const p: any = projectById.get(String(r.id));
      if (!p) return [];
      const cid = p.clientRef ? String(p.clientRef) : null;
      return [{ id: String(p._id), code: p.code, name: p.name, client: (cid && clientName.get(cid)) || p.client || null, seconds: secs(r.seconds), people: r.people.size, items: r.items }];
    }),
    byDepartment: byDepartment.map((r) => {
      const d: any = departments.find((x: any) => String(x._id) === String(r.id));
      return { id: d ? String(d._id) : null, name: d?.name ?? "No department", color: d?.color ?? "#94a3b8", seconds: secs(r.seconds), people: r.people.size };
    }),
    byEmployee: people.flatMap((r) => {
      const u: any = userById.get(String(r.id));
      if (!u) return [];
      return [{ user: toUserRef(u)!, department: u.department?.name ?? null, seconds: secs(r.seconds), projects: r.projects.size }];
    }),
    othersSeconds: secs(othersSeconds),
    seesEveryone,
    byClient: [...byClient.values()].map((c) => ({ ...c, seconds: secs(c.seconds) })).sort((a, b) => b.seconds - a.seconds),
    trend: { unit, points: trend.map((r) => ({ bucket: String(r.id), seconds: secs(r.seconds) })) },
  };
}
