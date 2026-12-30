import "server-only";
import { differenceInCalendarDays, endOfDay, format, getISODay, parseISO, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import type { CurrentUser } from "@/lib/auth/current-user";
import { forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { DEFAULT_CURRENCY, OPEN_PROJECT_STATUSES, OPEN_TASK_STATUSES, humanize, type Currency } from "@/lib/constants";
import { toCsv } from "@/lib/csv";
import { hoursText as hoursFigure, tableDoc, toPdf, toXlsx, type ExportDoc, type ExportTable } from "@/lib/report-export";
import { hasPermission } from "@/lib/permissions";
import type { CostRateInput, ReportFilterInput } from "@/lib/validations/report";
import { CostRate, DailyUpdate, Department, Milestone, Project, ProjectDepartment, ProjectMember, Task, Ticket, User, WorkloadSettings } from "@/models";
import type {
  BreakdownRow, CostRatesDTO, DelaysReportDTO, DepartmentReportRow, DepartmentsReportDTO, EstimatesReportDTO, PeopleReportDTO, PersonReportRow,
  ProjectReportDTO, ProjectReportRow, ProjectsReportDTO, ReportOptionsDTO, ReportRange, ReportSummaryDTO, TimeEntryRow, TimesheetDTO,
} from "@/types/report";
import { accessContext, type AccessContext } from "./access";
import { USER_REF_FIELDS, iso, toUserRef } from "./mappers";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Reports: hours, projects, departments, people, estimates, delays and (with `report:financials`) money.
 *
 * Definitions, used the same way in every report and in the CSV files:
 *   Hours        Time logged on tasks and tickets: timer sessions, typed-in entries, and a session still running
 *                (counted up to now). An entry belongs to the day it STARTED. This is the source of truth;
 *                daily-update hours are self-reported and shown next to it only for comparison.
 *   Project time Hours on a task or ticket that belongs to a project. Internal time = tickets with no project.
 *   Capacity     Working days in the range (Workload settings: days per week, from Monday) × hours per day,
 *                counted from the person's joining date.
 *   Utilisation  Hours ÷ capacity.
 *   On time      Completed on or before its due date (tasks with a due date only).
 *   Labour cost  Each entry × the person's hourly cost in effect on the day it started. Entries by someone with
 *                no rate yet are "unrated" and reported separately, never guessed.
 *   Margin       Project budget − labour cost to date (only when the budget is in the company currency).
 *
 * Who sees what: `report:company` sees everything; otherwise `report:project` covers projects they manage and
 * `report:department` the departments they head or lead (only those departments' work, and no project money).
 */

const COMPANY_CURRENCY: Currency = DEFAULT_CURRENCY;
const DAY = 86_400_000;

export type ReportScope = {
  user: CurrentUser;
  ctx: AccessContext;
  company: boolean;
  /** Projects seen in full (null = every project). */
  projects: Set<string> | null;
  /** Departments whose work is seen in any project (null = every department). */
  departments: Set<string> | null;
  financials: boolean;
  canEditRates: boolean;
  label: string;
};

export async function reportScope(user: CurrentUser): Promise<ReportScope> {
  const company = hasPermission(user, "report:company");
  const byProject = hasPermission(user, "report:project");
  const byDept = hasPermission(user, "report:department");
  if (!company && !byProject && !byDept) throw forbidden("You don't have access to reports");
  const ctx = await accessContext(user);
  const financials = hasPermission(user, "report:financials");
  const canEditRates = financials && hasPermission(user, "settings:manage");
  if (company) return { user, ctx, company, projects: null, departments: null, financials, canEditRates, label: "Whole company" };
  const projects = new Set(byProject ? ctx.managed : []);
  const departments = new Set(byDept ? [...ctx.headed, ...ctx.led] : []);
  const parts = [projects.size ? `${projects.size} project${projects.size === 1 ? "" : "s"} you manage` : "", departments.size ? `${departments.size} department${departments.size === 1 ? "" : "s"} you head or lead` : ""].filter(Boolean);
  return { user, ctx, company, projects, departments, financials, canEditRates, label: parts.join(" and ") || "Nothing yet: you don't manage a project or head a department" };
}

/* ------------------------------------------------------------------ */
/* Range, capacity, rates                                              */
/* ------------------------------------------------------------------ */

type Range = { from: Date; to: Date; label: ReportRange };

async function rangeOf(f: ReportFilterInput): Promise<Range & { hoursPerDay: number; daysPerWeek: number }> {
  const to = f.to ? endOfDay(parseISO(f.to)) : endOfDay(new Date());
  const from = f.from ? startOfDay(parseISO(f.from)) : startOfMonth(to);
  if (to.getTime() - from.getTime() > 3 * 366 * DAY) throw unprocessable("Choose a range of 3 years or less", { from: "Range too long" });
  const settings: any = await WorkloadSettings.findOne({ key: "default" }).lean();
  const hoursPerDay = settings?.hoursPerDay ?? 8;
  const daysPerWeek = settings?.daysPerWeek ?? 5;
  return { from, to, hoursPerDay, daysPerWeek, label: { from: format(from, "yyyy-MM-dd"), to: format(to, "yyyy-MM-dd"), workingDays: workingDays(from, to, daysPerWeek) } };
}

/** Days in [from, to] that are working days (Monday first: 5 = Mon–Fri, 6 = Mon–Sat). */
function workingDays(from: Date, to: Date, daysPerWeek: number): number {
  if (to < from) return 0;
  let n = 0;
  for (let d = startOfDay(from); d <= to; d = new Date(d.getTime() + DAY)) if (getISODay(d) <= daysPerWeek) n++;
  return n;
}

type RateBook = Map<string, { from: number; rate: number }[]>;

async function rateBook(): Promise<RateBook> {
  const rows: any[] = await CostRate.find({ currency: COMPANY_CURRENCY }).sort({ effectiveFrom: 1 }).lean();
  const book: RateBook = new Map();
  for (const r of rows) {
    const list = book.get(String(r.user)) ?? [];
    list.push({ from: new Date(r.effectiveFrom).getTime(), rate: r.hourlyCost });
    book.set(String(r.user), list);
  }
  return book;
}
function rateAt(book: RateBook, user: string | null, at: number): number | null {
  if (!user) return null;
  let rate: number | null = null;
  for (const r of book.get(user) ?? []) { if (r.from <= at) rate = r.rate; else break; }
  return rate;
}
const money = (n: number) => Math.round(n * 100) / 100;

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

type Entry = {
  id: string; source: "TASK" | "TICKET"; itemId: string; number: string; title: string;
  project: string | null; department: string | null; user: string | null;
  start: number; end: number | null; seconds: number; kind: "TIMER" | "MANUAL" | "RUNNING"; edited: boolean; note: string;
};

type Data = {
  tasks: any[];
  tickets: any[];
  entries: Entry[];
  projects: Map<string, any>;
  departments: Map<string, any>;
  users: Map<string, any>;
  /** Project ids seen only through the viewer's departments. */
  partial: Set<string>;
  secondsByItem: Map<string, number>;
};

const TASK_FIELDS = "taskNumber title project department owner collaborators status estimatedHours startDate dueDate completedAt createdAt timer timeLog blocker milestone";
const TICKET_FIELDS = "ticketNumber title project targetDepartment assignee status estimatedHours dueDate completedAt createdAt timer timeLog";

/** The project ids a client filter narrows to. */
async function clientProjects(client: string): Promise<string[]> {
  return (await Project.find({ clientRef: oid(client) }).distinct("_id")).map(String);
}

/** Tasks and tickets this person may report on, narrowed by the filters (not by date: each view applies the range). */
async function load(scope: ReportScope, f: ReportFilterInput): Promise<Data> {
  const and: any[] = [];
  const ticketAnd: any[] = [];
  if (!scope.company) {
    const p = [...(scope.projects ?? [])].map(oid);
    const d = [...(scope.departments ?? [])].map(oid);
    and.push({ $or: [{ project: { $in: p } }, { department: { $in: d } }] });
    ticketAnd.push({ $or: [{ project: { $in: p } }, { targetDepartment: { $in: d } }] });
  }
  if (f.project) { and.push({ project: oid(f.project) }); ticketAnd.push({ project: oid(f.project) }); }
  if (f.department) { and.push({ department: oid(f.department) }); ticketAnd.push({ targetDepartment: oid(f.department) }); }
  if (f.client) {
    const ids = (await clientProjects(f.client)).map(oid);
    and.push({ project: { $in: ids } });
    ticketAnd.push({ project: { $in: ids } });
  }
  const [tasks, tickets] = await Promise.all([
    Task.find(and.length ? { $and: and } : {}).select(TASK_FIELDS).lean(),
    Ticket.find({ $and: [...ticketAnd, { status: { $ne: "DRAFT" } }] }).select(TICKET_FIELDS).lean(),
  ]) as [any[], any[]];

  const now = Date.now();
  const entries: Entry[] = [];
  const secondsByItem = new Map<string, number>();
  const push = (item: any, source: "TASK" | "TICKET") => {
    const itemId = String(item._id);
    const base = {
      source, itemId, number: source === "TASK" ? item.taskNumber : item.ticketNumber, title: item.title,
      project: item.project ? String(item.project) : null,
      department: source === "TASK" ? (item.department ? String(item.department) : null) : (item.targetDepartment ? String(item.targetDepartment) : null),
    };
    let total = 0;
    for (const l of item.timeLog ?? []) {
      const seconds = Math.max(0, Math.round(l.seconds ?? 0));
      total += seconds;
      entries.push({ ...base, id: String(l._id), user: l.user ? String(l.user) : null, start: new Date(l.startedAt).getTime(), end: l.endedAt ? new Date(l.endedAt).getTime() : null, seconds, kind: l.addedBy ? "MANUAL" : "TIMER", edited: !!l.editedAt, note: l.editReason || l.pauseReason || "" });
    }
    if (item.timer?.running && item.timer.startedAt) {
      const start = new Date(item.timer.startedAt).getTime();
      const seconds = Math.max(0, Math.round((now - start) / 1000));
      total += seconds;
      entries.push({ ...base, id: `${itemId}-running`, user: item.timer.by ? String(item.timer.by) : null, start, end: null, seconds, kind: "RUNNING", edited: false, note: "" });
    }
    secondsByItem.set(itemId, total);
  };
  tasks.forEach((t) => push(t, "TASK"));
  tickets.forEach((t) => push(t, "TICKET"));

  const projectIds = new Set<string>([...tasks, ...tickets].map((t) => (t.project ? String(t.project) : "")).filter(Boolean));
  if (scope.projects) scope.projects.forEach((p) => projectIds.add(p));
  const userIds = new Set<string>();
  for (const e of entries) if (e.user) userIds.add(e.user);
  for (const t of tasks) if (t.owner) userIds.add(String(t.owner));
  for (const t of tickets) if (t.assignee) userIds.add(String(t.assignee));

  const [projects, departments, users] = await Promise.all([
    Project.find(scope.company ? { isArchived: { $ne: true } } : { _id: { $in: [...projectIds].map(oid) } })
      .select("code name client clientRef status manager startDate endDate budget currency departments description isArchived updatedAt").populate("manager", USER_REF_FIELDS).lean(),
    Department.find().select("name color").lean(),
    User.find({ _id: { $in: [...userIds].map(oid) } }).select(`${USER_REF_FIELDS} department role joiningDate status`).populate("role", "name key").lean(),
  ]) as [any[], any[], any[]];

  const partial = new Set<string>();
  if (!scope.company) for (const p of projects) if (!scope.projects?.has(String(p._id))) partial.add(String(p._id));
  return {
    tasks, tickets, entries, secondsByItem, partial,
    projects: new Map(projects.map((p) => [String(p._id), p])),
    departments: new Map(departments.map((d) => [String(d._id), d])),
    users: new Map(users.map((u) => [String(u._id), u])),
  };
}

const inRange = (r: Range, t: number | null | undefined) => t != null && t >= r.from.getTime() && t <= r.to.getTime();
const ms = (d: unknown) => (d ? new Date(d as string).getTime() : null);
const deptName = (data: Data, id: string | null) => (id ? data.departments.get(id)?.name ?? "—" : "—");
const userName = (data: Data, id: string | null) => (id ? data.users.get(id)?.name ?? "—" : "—");
const onTime = (t: any) => !!t.dueDate && !!t.completedAt && new Date(t.completedAt).getTime() <= endOfDay(new Date(t.dueDate)).getTime();
const isOverdue = (t: any, now: number) => OPEN_TASK_STATUSES.includes(t.status) && !!t.dueDate && endOfDay(new Date(t.dueDate)).getTime() < now;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
/** Entries narrowed by the employee filter. */
const byEmployee = (f: ReportFilterInput) => (e: Entry) => !f.employee || e.user === f.employee;

function costOf(book: RateBook, e: Entry): number | null {
  const r = rateAt(book, e.user, e.start);
  return r == null ? null : (e.seconds / 3600) * r;
}

/** Priced cost of some entries and the hours that couldn't be priced. */
function costSplit(book: RateBook | null, list: Entry[]): { cost: number | null; unrated: number } {
  if (!book) return { cost: null, unrated: 0 };
  let cost = 0, unrated = 0;
  for (const e of list) { const c = costOf(book, e); if (c == null) unrated += e.seconds; else cost += c; }
  return { cost: money(cost), unrated };
}

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

export async function reportOptions(scope: ReportScope): Promise<ReportOptionsDTO> {
  const projectFilter: any = scope.company ? { isArchived: { $ne: true }, status: { $nin: ["DRAFT", "HANDOVER_PENDING", "PM_REJECTED"] } } : {
    $or: [{ _id: { $in: [...(scope.projects ?? [])].map(oid) } }, { departments: { $in: [...(scope.departments ?? [])].map(oid) } }],
  };
  const deptFilter: any = scope.company ? {} : { _id: { $in: [...(scope.departments ?? [])].map(oid) } };
  const [projects, departments] = await Promise.all([
    Project.find(projectFilter).select("code name status clientRef").sort({ createdAt: -1 }).populate("clientRef", "name").lean(),
    Department.find(deptFilter).select("name color").sort({ name: 1 }).lean(),
  ]) as [any[], any[]];
  // A project manager also filters by the departments working on their projects.
  if (!scope.company && scope.projects?.size) {
    const withDepts: any[] = await Project.find({ _id: { $in: [...scope.projects].map(oid) } }).select("departments").lean();
    const ids = withDepts.flatMap((p) => p.departments ?? []);
    const more: any[] = await Department.find({ _id: { $in: ids } }).select("name color").lean();
    for (const d of more) if (!departments.some((x) => String(x._id) === String(d._id))) departments.push(d);
  }
  const empFilter: any = scope.company ? { status: "ACTIVE" } : { status: "ACTIVE", $or: [{ department: { $in: departments.map((d) => d._id) } }, { _id: { $in: await ProjectMember.find({ project: { $in: [...(scope.projects ?? [])].map(oid) }, isActive: true }).distinct("user") } }] };
  const employees: any[] = await User.find(empFilter).select("name department").populate("department", "name").sort({ name: 1 }).lean();
  const clients = new Map<string, string>();
  for (const p of projects) if (p.clientRef?._id) clients.set(String(p.clientRef._id), p.clientRef.name);
  return {
    scopeLabel: scope.label,
    company: scope.company,
    financials: scope.financials,
    canEditRates: scope.canEditRates,
    currency: COMPANY_CURRENCY,
    projects: projects.map((p) => ({ id: String(p._id), code: p.code, name: p.name, status: p.status })),
    departments: departments.sort((a, b) => a.name.localeCompare(b.name)).map((d) => ({ id: String(d._id), name: d.name, color: d.color ?? "#6366f1" })),
    employees: employees.map((u) => ({ id: String(u._id), name: u.name, department: u.department?.name ?? null })),
    clients: [...clients].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export async function reportSummary(scope: ReportScope, f: ReportFilterInput): Promise<ReportSummaryDTO> {
  const range = await rangeOf(f);
  const data = await load(scope, f);
  const book = scope.financials ? await rateBook() : null;
  const now = Date.now();
  const entries = data.entries.filter((e) => inRange(range, e.start)).filter(byEmployee(f));
  const sum = (list: Entry[]) => list.reduce((n, e) => n + e.seconds, 0);

  const weeks = new Map<string, { seconds: number; cost: number }>();
  for (let d = startOfWeek(range.from, { weekStartsOn: 1 }); d <= range.to; d = new Date(d.getTime() + 7 * DAY)) weeks.set(format(d, "yyyy-MM-dd"), { seconds: 0, cost: 0 });
  const byDept = new Map<string, number>();
  const byProject = new Map<string, number>();
  let cost = 0, unrated = 0;
  for (const e of entries) {
    const w = weeks.get(format(startOfWeek(new Date(e.start), { weekStartsOn: 1 }), "yyyy-MM-dd"));
    const c = book ? costOf(book, e) : null;
    if (w) { w.seconds += e.seconds; w.cost += c ?? 0; }
    if (book) { if (c == null) unrated += e.seconds; else cost += c; }
    if (e.department) byDept.set(e.department, (byDept.get(e.department) ?? 0) + e.seconds);
    if (e.project) byProject.set(e.project, (byProject.get(e.project) ?? 0) + e.seconds);
  }

  const tasks = data.tasks.filter((t) => !f.employee || String(t.owner) === f.employee);
  const completed = tasks.filter((t) => t.status === "COMPLETED" && inRange(range, ms(t.completedAt)));
  const withDue = completed.filter((t) => t.dueDate);
  const projects = [...data.projects.values()].filter((p) => !["DRAFT", "HANDOVER_PENDING", "PM_REJECTED"].includes(p.status));
  const active = projects.filter((p) => OPEN_PROJECT_STATUSES.includes(p.status));
  const closedIn = projects.filter((p) => p.status === "COMPLETED" && inRange(range, completedOn(data, p)));
  const pastDeadline = active.filter((p) => p.endDate && endOfDay(new Date(p.endDate)).getTime() < now);

  const reported = await reportedSeconds(scope, range, new Set(entries.map((e) => e.user!).filter(Boolean)), f);
  const warnings: string[] = [];
  if (book && unrated) warnings.push(`${hoursText(unrated)} were logged by people without a cost rate, so they are not in the labour cost. Add their rates under Cost rates.`);
  const manual = sum(entries.filter((e) => e.kind === "MANUAL"));
  if (manual && manual / Math.max(1, sum(entries)) > 0.3) warnings.push(`${Math.round((manual / sum(entries)) * 100)}% of the hours were typed in by hand rather than recorded by the timer.`);
  const edited = entries.filter((e) => e.edited).length;
  if (edited) warnings.push(`${edited} time entr${edited === 1 ? "y was" : "ies were"} corrected after being recorded. See the Timesheet (filter: Edited).`);
  const running = entries.filter((e) => e.kind === "RUNNING");
  const long = running.filter((e) => e.seconds > 12 * 3600);
  if (long.length) warnings.push(`${long.length} timer${long.length === 1 ? " has" : "s have"} been running for more than 12 hours; someone may have forgotten to pause.`);
  if (pastDeadline.length) warnings.push(`${pastDeadline.length} open project${pastDeadline.length === 1 ? " is" : "s are"} past the deadline.`);
  if (reported != null && Math.abs(reported - sum(entries)) > Math.max(3600, sum(entries) * 0.2)) warnings.push(`Daily updates report ${hoursText(reported)}, but ${hoursText(sum(entries))} were logged on tasks and tickets. Check the People report for who differs.`);

  return {
    range: range.label,
    currency: COMPANY_CURRENCY,
    hours: {
      total: sum(entries),
      project: sum(entries.filter((e) => e.project)),
      internal: sum(entries.filter((e) => !e.project)),
      manual,
      edited,
      entries: entries.length,
      people: new Set(entries.map((e) => e.user).filter(Boolean)).size,
      runningNow: running.length,
      reported: reported ?? 0,
    },
    tasks: {
      completed: completed.length,
      completedWithDue: withDue.length,
      onTime: withDue.filter(onTime).length,
      overdueNow: tasks.filter((t) => isOverdue(t, now)).length,
      blockedNow: tasks.filter((t) => OPEN_TASK_STATUSES.includes(t.status) && t.blocker?.isBlocked).length,
      created: tasks.filter((t) => inRange(range, ms(t.createdAt))).length,
    },
    projects: { inScope: projects.length, active: active.length, completedInRange: closedIn.length, pastDeadline: pastDeadline.length },
    money: book ? {
      cost: money(cost),
      unratedSeconds: unrated,
      budgetOfActive: money(active.filter((p) => !data.partial.has(String(p._id)) && (p.currency ?? COMPANY_CURRENCY) === COMPANY_CURRENCY).reduce((n, p) => n + (p.budget ?? 0), 0)),
    } : null,
    byWeek: [...weeks].map(([week, v]) => ({ week, seconds: v.seconds, cost: book ? money(v.cost) : null })),
    byDepartment: [...byDept].map(([id, seconds]) => ({ id, name: deptName(data, id), color: data.departments.get(id)?.color ?? "#6366f1", seconds })).sort((a, b) => b.seconds - a.seconds),
    topProjects: [...byProject].map(([id, seconds]) => ({ id, code: data.projects.get(id)?.code ?? "", name: data.projects.get(id)?.name ?? "—", seconds })).sort((a, b) => b.seconds - a.seconds).slice(0, 8),
    warnings,
  };
}

function hoursText(seconds: number) {
  const h = seconds / 3600;
  return `${h >= 10 ? Math.round(h) : Math.round(h * 10) / 10} h`;
}

/** Daily-update hours in the range for these people (only where the viewer may see people's own reports). */
async function reportedSeconds(scope: ReportScope, range: Range, users: Set<string>, f: ReportFilterInput): Promise<number | null> {
  if (!scope.company && !scope.departments?.size) return null;
  const match: any = { date: { $gte: startOfDay(range.from), $lte: range.to } };
  if (f.employee) match.user = oid(f.employee);
  else if (!scope.company) match.department = { $in: [...scope.departments!].map(oid) };
  else if (users.size && (f.project || f.department || f.client)) match.user = { $in: [...users].map(oid) };
  const rows = await DailyUpdate.aggregate([{ $match: match }, { $group: { _id: null, h: { $sum: "$totalHours" } } }]);
  return rows.length ? Math.round(rows[0].h * 3600) : null;
}

/* ------------------------------------------------------------------ */
/* Timesheet                                                           */
/* ------------------------------------------------------------------ */

export async function reportTimesheet(scope: ReportScope, f: ReportFilterInput, all = false): Promise<TimesheetDTO> {
  const range = await rangeOf(f);
  const data = await load(scope, f);
  const book = scope.financials ? await rateBook() : null;
  let list = data.entries.filter((e) => inRange(range, e.start)).filter(byEmployee(f));
  if (f.kind === "EDITED") list = list.filter((e) => e.edited);
  else if (f.kind) list = list.filter((e) => e.kind === f.kind);
  list.sort((a, b) => b.start - a.start);

  const matrix = new Map<string, { seconds: number; projects: Map<string, number> }>();
  let cost = 0, unrated = 0;
  for (const e of list) {
    const key = e.user ?? "";
    const m = matrix.get(key) ?? { seconds: 0, projects: new Map() };
    m.seconds += e.seconds;
    m.projects.set(e.project ?? "", (m.projects.get(e.project ?? "") ?? 0) + e.seconds);
    matrix.set(key, m);
    if (book) { const c = costOf(book, e); if (c == null) unrated += e.seconds; else cost += c; }
  }
  const page = all ? list : list.slice((f.page - 1) * f.pageSize, f.page * f.pageSize);
  const row = (e: Entry): TimeEntryRow => {
    const p = e.project ? data.projects.get(e.project) : null;
    const c = book ? costOf(book, e) : null;
    return {
      id: e.id, source: e.source, itemId: e.itemId, number: e.number, title: e.title,
      project: p ? { id: String(p._id), code: p.code, name: p.name } : null,
      department: e.department ? { id: e.department, name: deptName(data, e.department) } : null,
      user: toUserRef(e.user ? data.users.get(e.user) : null),
      startedAt: new Date(e.start).toISOString(), endedAt: e.end ? new Date(e.end).toISOString() : null,
      seconds: e.seconds, kind: e.kind, edited: e.edited, note: e.note, cost: c == null ? null : money(c),
    };
  };
  return {
    range: range.label,
    currency: COMPANY_CURRENCY,
    items: page.map(row),
    total: list.length,
    page: f.page,
    pageSize: f.pageSize,
    totals: { seconds: list.reduce((n, e) => n + e.seconds, 0), cost: book ? money(cost) : null, unratedSeconds: unrated, manualSeconds: list.filter((e) => e.kind === "MANUAL").reduce((n, e) => n + e.seconds, 0), editedEntries: list.filter((e) => e.edited).length },
    matrix: [...matrix].map(([uid, m]) => ({
      user: toUserRef(data.users.get(uid)) ?? { id: "", name: "Unknown", email: "", avatarUrl: "", designation: "" },
      seconds: m.seconds,
      projects: [...m.projects].map(([pid, seconds]) => ({ id: pid || null, label: pid ? `${data.projects.get(pid)?.code ?? ""} ${data.projects.get(pid)?.name ?? ""}`.trim() : "Internal (no project)", seconds })).sort((a, b) => b.seconds - a.seconds),
    })).sort((a, b) => b.seconds - a.seconds),
  };
}

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

/** When a closed project finished: its last completed task, else when it was last changed. */
function completedOn(data: Data, p: any): number | null {
  if (p.status !== "COMPLETED") return null;
  let last: number | null = null;
  for (const t of data.tasks) if (String(t.project) === String(p._id) && t.completedAt) last = Math.max(last ?? 0, new Date(t.completedAt).getTime());
  return last ?? ms(p.updatedAt);
}

async function quotationsFor(ids: string[]): Promise<Map<string, number>> {
  const rows: any[] = await ProjectDepartment.find({ project: { $in: ids.map(oid) }, "quotation.amount": { $ne: null }, "quotation.currency": COMPANY_CURRENCY }).select("project quotation").lean();
  const out = new Map<string, number>();
  for (const r of rows) out.set(String(r.project), (out.get(String(r.project)) ?? 0) + (r.quotation?.amount ?? 0));
  return out;
}

function projectRow(scope: ReportScope, data: Data, p: any, range: Range, book: RateBook | null, quotes: Map<string, number>, now: number): ProjectReportRow {
  const id = String(p._id);
  const tasks = data.tasks.filter((t) => String(t.project) === id);
  const entries = data.entries.filter((e) => e.project === id);
  const counted = tasks.filter((t) => t.status !== "CANCELLED");
  const completed = counted.filter((t) => t.status === "COMPLETED");
  const est = counted.filter((t) => typeof t.estimatedHours === "number");
  const estimatedHours = est.length ? Math.round(est.reduce((n, t) => n + t.estimatedHours, 0) * 10) / 10 : null;
  const loggedOnEstimated = est.reduce((n, t) => n + (data.secondsByItem.get(String(t._id)) ?? 0), 0);
  const secondsToDate = entries.reduce((n, e) => n + e.seconds, 0);
  const secondsInRange = entries.filter((e) => inRange(range, e.start)).reduce((n, e) => n + e.seconds, 0);
  const done = completedOn(data, p);
  const end = p.endDate ? endOfDay(new Date(p.endDate)) : null;
  const daysLate = end ? differenceInCalendarDays(done ? new Date(done) : new Date(now), end) : null;
  const first = entries.reduce<number | null>((m, e) => (m == null || e.start < m ? e.start : m), null);
  const partial = data.partial.has(id);

  let m: ProjectReportRow["money"] = null;
  if (book && !partial) {
    let costToDate = 0, costInRange = 0, unrated = 0;
    for (const e of entries) {
      const c = costOf(book, e);
      if (c == null) { unrated += e.seconds; continue; }
      costToDate += c;
      if (inRange(range, e.start)) costInRange += c;
    }
    const sameCurrency = (p.currency ?? COMPANY_CURRENCY) === COMPANY_CURRENCY;
    const budget = p.budget ?? null;
    // An unpriced hour would make the margin look better than it is, so no margin until every hour has a rate.
    const costComplete = unrated === 0;
    const margin = budget != null && sameCurrency && costComplete ? budget - costToDate : null;
    m = {
      budget, currency: p.currency ?? COMPANY_CURRENCY,
      quotations: quotes.has(id) ? money(quotes.get(id)!) : null,
      costToDate: money(costToDate), costInRange: money(costInRange),
      margin: margin == null ? null : money(margin),
      marginPct: margin != null && budget ? Math.round((margin / budget) * 1000) / 10 : null,
      burnPct: budget && sameCurrency && costComplete ? Math.round((costToDate / budget) * 1000) / 10 : null,
      unratedSeconds: unrated,
      costComplete,
    };
  }
  return {
    id, code: p.code, name: p.name, client: p.client ?? "", manager: toUserRef(p.manager), status: p.status, partial,
    startDate: iso(p.startDate), endDate: iso(p.endDate), firstWork: first ? new Date(first).toISOString() : null,
    completedOn: done ? new Date(done).toISOString() : null, daysLate,
    departments: new Set(counted.map((t) => String(t.department)).filter((x) => x !== "null")).size,
    people: new Set(entries.map((e) => e.user).filter(Boolean)).size,
    tasks: {
      total: tasks.length, completed: completed.length, cancelled: tasks.length - counted.length,
      open: counted.filter((t) => OPEN_TASK_STATUSES.includes(t.status)).length,
      overdue: counted.filter((t) => isOverdue(t, now)).length,
      blocked: counted.filter((t) => OPEN_TASK_STATUSES.includes(t.status) && t.blocker?.isBlocked).length,
      percent: counted.length ? Math.round((completed.length / counted.length) * 100) : 0,
    },
    estimatedHours, secondsToDate, secondsInRange,
    effortVariancePct: estimatedHours ? Math.round(((loggedOnEstimated / 3600 - estimatedHours) / estimatedHours) * 1000) / 10 : null,
    money: m,
  };
}

export async function reportProjects(scope: ReportScope, f: ReportFilterInput): Promise<ProjectsReportDTO> {
  const range = await rangeOf(f);
  const data = await load(scope, f);
  const book = scope.financials ? await rateBook() : null;
  const now = Date.now();
  let list = [...data.projects.values()].filter((p) => !["DRAFT", "HANDOVER_PENDING", "PM_REJECTED"].includes(p.status));
  if (f.project) list = list.filter((p) => String(p._id) === f.project);
  if (f.client) list = list.filter((p) => String(p.clientRef ?? "") === f.client);
  if (f.status === "OPEN") list = list.filter((p) => OPEN_PROJECT_STATUSES.includes(p.status));
  else if (f.status === "CLOSED") list = list.filter((p) => p.status === "COMPLETED");
  else if (f.status === "CANCELLED") list = list.filter((p) => p.status === "CANCELLED");
  if (f.department) list = list.filter((p) => data.tasks.some((t) => String(t.project) === String(p._id)));
  if (f.employee) list = list.filter((p) => data.entries.some((e) => e.project === String(p._id) && e.user === f.employee) || data.tasks.some((t) => String(t.project) === String(p._id) && String(t.owner) === f.employee));
  const quotes = book ? await quotationsFor(list.map((p) => String(p._id))) : new Map();
  const rows = list.map((p) => projectRow(scope, data, p, range, book, quotes, now))
    .sort((a, b) => Number(OPEN_PROJECT_STATUSES.includes(b.status)) - Number(OPEN_PROJECT_STATUSES.includes(a.status)) || b.secondsInRange - a.secondsInRange || a.code.localeCompare(b.code));
  return {
    range: range.label, currency: COMPANY_CURRENCY, rows,
    totals: {
      secondsInRange: rows.reduce((n, r) => n + r.secondsInRange, 0),
      secondsToDate: rows.reduce((n, r) => n + r.secondsToDate, 0),
      cost: book ? money(rows.reduce((n, r) => n + (r.money?.costToDate ?? 0), 0)) : null,
      budget: book ? money(rows.reduce((n, r) => n + (r.money && r.money.currency === COMPANY_CURRENCY ? r.money.budget ?? 0 : 0), 0)) : null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* One project                                                         */
/* ------------------------------------------------------------------ */

export async function reportProject(scope: ReportScope, id: string, f: ReportFilterInput): Promise<ProjectReportDTO> {
  if (!/^[a-f\d]{24}$/i.test(id)) throw notFound("Project not found");
  const range = await rangeOf(f);
  const data = await load(scope, { ...f, project: id, client: "" });
  const p = data.projects.get(id);
  if (!p || (!scope.company && !scope.projects?.has(id) && !data.tasks.length)) throw notFound("Project not found");
  const book = scope.financials ? await rateBook() : null;
  const now = Date.now();
  const quotes = book ? await quotationsFor([id]) : new Map();
  const row = projectRow(scope, data, p, range, book, quotes, now);
  const showMoney = !!book && !row.partial;
  const quoteByDept = new Map<string, number>();
  if (showMoney) {
    const pd: any[] = await ProjectDepartment.find({ project: oid(id), "quotation.amount": { $ne: null } }).select("department quotation").lean();
    for (const r of pd) quoteByDept.set(String(r.department), r.quotation.amount);
  }

  const breakdown = (key: (t: any) => string | null, entryKey: (e: Entry) => string | null, name: (k: string | null) => string): BreakdownRow[] => {
    const keys = new Set<string | null>([...data.tasks.map(key), ...data.entries.map(entryKey)]);
    return [...keys].map((k) => {
      const tasks = data.tasks.filter((t) => key(t) === k && t.status !== "CANCELLED");
      const entries = data.entries.filter((e) => entryKey(e) === k);
      const est = tasks.filter((t) => typeof t.estimatedHours === "number");
      const completed = tasks.filter((t) => t.status === "COMPLETED");
      const withDue = completed.filter((t) => t.dueDate);
      const split = costSplit(showMoney ? book : null, entries);
      return {
        id: k, name: name(k),
        secondsToDate: entries.reduce((n, e) => n + e.seconds, 0),
        secondsInRange: entries.filter((e) => inRange(range, e.start)).reduce((n, e) => n + e.seconds, 0),
        estimatedHours: est.length ? Math.round(est.reduce((n, t) => n + t.estimatedHours, 0) * 10) / 10 : null,
        tasks: { total: tasks.length, completed: completed.length, onTime: withDue.filter(onTime).length, withDue: withDue.length, overdue: tasks.filter((t) => isOverdue(t, now)).length },
        // A total that leaves out unpriced hours would look cheaper than it was, so show none.
        cost: split.unrated ? null : split.cost,
        unratedSeconds: split.unrated,
      };
    }).filter((r) => r.secondsToDate || r.tasks.total).sort((a, b) => b.secondsToDate - a.secondsToDate);
  };

  const departments = breakdown((t) => (t.department ? String(t.department) : null), (e) => e.department, (k) => deptName(data, k))
    .map((r) => ({ ...r, color: r.id ? data.departments.get(r.id)?.color : undefined, quotation: showMoney ? quoteByDept.get(r.id ?? "") ?? null : undefined }));
  const people = breakdown((t) => (t.owner ? String(t.owner) : null), (e) => e.user, (k) => (k ? userName(data, k) : "No owner"))
    .map((r) => ({ ...r, department: r.id ? deptName(data, data.users.get(r.id)?.department ? String(data.users.get(r.id).department) : null) : null }));

  const msRows: any[] = await Milestone.find({ project: oid(id) }).sort({ dueDate: 1 }).lean();
  const milestones = msRows.map((m) => {
    const tasks = data.tasks.filter((t) => String(t.milestone ?? "") === String(m._id) && t.status !== "CANCELLED");
    return {
      id: String(m._id), title: m.title, status: m.status, dueDate: iso(m.dueDate), completedAt: iso(m.completedAt),
      tasks: tasks.length, completed: tasks.filter((t) => t.status === "COMPLETED").length,
      seconds: tasks.reduce((n, t) => n + (data.secondsByItem.get(String(t._id)) ?? 0), 0),
    };
  });
  const msTitle = new Map(msRows.map((m) => [String(m._id), m.title]));

  const tasks = data.tasks.map((t) => {
    const seconds = data.secondsByItem.get(String(t._id)) ?? 0;
    const est = typeof t.estimatedHours === "number" ? t.estimatedHours : null;
    const due = t.dueDate ? endOfDay(new Date(t.dueDate)) : null;
    const end = t.completedAt ? new Date(t.completedAt) : OPEN_TASK_STATUSES.includes(t.status) ? new Date(now) : null;
    const late = due && end ? differenceInCalendarDays(end, due) : null;
    const split = costSplit(showMoney ? book : null, data.entries.filter((e) => e.itemId === String(t._id)));
    const cost = split.unrated ? null : split.cost;
    return {
      id: String(t._id), number: t.taskNumber, title: t.title, department: t.department ? deptName(data, String(t.department)) : null,
      owner: t.owner ? userName(data, String(t.owner)) : null, status: t.status, milestone: t.milestone ? msTitle.get(String(t.milestone)) ?? null : null,
      estimatedHours: est, seconds, variancePct: est ? Math.round(((seconds / 3600 - est) / est) * 1000) / 10 : null,
      startDate: iso(t.startDate), dueDate: iso(t.dueDate), completedAt: iso(t.completedAt), daysLate: late != null && late > 0 ? late : late != null ? 0 : null, cost,
    };
  }).sort((a, b) => (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9"));

  return {
    range: range.label, currency: COMPANY_CURRENCY,
    project: { ...row, description: p.description ?? "" },
    departments, people, milestones, tasks,
    tickets: data.tickets.map((t) => ({ id: String(t._id), number: t.ticketNumber, title: t.title, status: t.status, seconds: data.secondsByItem.get(String(t._id)) ?? 0 })),
  };
}

/* ------------------------------------------------------------------ */
/* Departments and people                                              */
/* ------------------------------------------------------------------ */

/** People counted for capacity: active, in the department, and joined before the range ended. */
async function staff(departmentIds: string[] | null): Promise<any[]> {
  const match: any = { status: "ACTIVE" };
  if (departmentIds) match.department = { $in: departmentIds.map(oid) };
  return User.find(match).select(`${USER_REF_FIELDS} department role joiningDate employeeId`).populate("role", "name key").lean();
}
function capacityOf(u: any, range: Range & { hoursPerDay: number; daysPerWeek: number }): number {
  const start = u.joiningDate && new Date(u.joiningDate) > range.from ? startOfDay(new Date(u.joiningDate)) : range.from;
  return workingDays(start, range.to, range.daysPerWeek) * range.hoursPerDay * 3600;
}

export async function reportDepartments(scope: ReportScope, f: ReportFilterInput): Promise<DepartmentsReportDTO> {
  const range = await rangeOf(f);
  const data = await load(scope, f);
  const book = scope.financials ? await rateBook() : null;
  const now = Date.now();
  const entries = data.entries.filter((e) => inRange(range, e.start)).filter(byEmployee(f));
  const ids = new Set<string>([...entries.map((e) => e.department ?? ""), ...data.tasks.map((t) => String(t.department ?? ""))].filter(Boolean));
  if (scope.company && !f.project && !f.client && !f.employee) data.departments.forEach((_, k) => ids.add(k));
  scope.departments?.forEach((d) => ids.add(d));
  if (f.department) [...ids].forEach((d) => d !== f.department && ids.delete(d));
  const people = await staff([...ids]);
  // Capacity is meaningful only for a whole department the viewer may see, not one seen through a single project.
  const ownsCapacity = (d: string) => scope.company || !!scope.departments?.has(d);

  const rows: DepartmentReportRow[] = [...ids].map((id) => {
    const d = data.departments.get(id);
    const list = entries.filter((e) => e.department === id);
    const seconds = list.reduce((n, e) => n + e.seconds, 0);
    const staffHere = people.filter((u) => String(u.department ?? "") === id);
    const capacity = ownsCapacity(id) && !f.project && !f.client ? staffHere.reduce((n, u) => n + capacityOf(u, range), 0) : 0;
    const tasks = data.tasks.filter((t) => String(t.department ?? "") === id && (!f.employee || String(t.owner) === f.employee));
    const completed = tasks.filter((t) => t.status === "COMPLETED" && inRange(range, ms(t.completedAt)));
    const withDue = completed.filter((t) => t.dueDate);
    const est = completed.filter((t) => typeof t.estimatedHours === "number");
    return {
      id, name: d?.name ?? "—", color: d?.color ?? "#6366f1",
      people: staffHere.length,
      capacitySeconds: capacity,
      seconds,
      projectSeconds: list.filter((e) => e.project).reduce((n, e) => n + e.seconds, 0),
      utilisationPct: capacity ? pct(seconds, capacity) : null,
      tasksCompleted: completed.length,
      completedWithDue: withDue.length,
      onTime: withDue.filter(onTime).length,
      overdueNow: tasks.filter((t) => isOverdue(t, now)).length,
      estimatedOfCompleted: est.length ? Math.round(est.reduce((n, t) => n + t.estimatedHours, 0) * 10) / 10 : null,
      actualOfCompleted: est.reduce((n, t) => n + (data.secondsByItem.get(String(t._id)) ?? 0), 0),
      cost: costSplit(book, list).cost,
      unratedSeconds: costSplit(book, list).unrated,
    };
  }).sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name));
  return { range: range.label, currency: COMPANY_CURRENCY, rows };
}

export async function reportPeople(scope: ReportScope, f: ReportFilterInput): Promise<PeopleReportDTO> {
  const range = await rangeOf(f);
  const data = await load(scope, f);
  const book = scope.financials ? await rateBook() : null;
  const now = Date.now();
  const entries = data.entries.filter((e) => inRange(range, e.start));

  // Who is listed: everyone in the viewer's departments (so people who logged nothing show up too), plus anyone
  // who logged time or owns a task in what the viewer can see.
  const ids = new Set<string>([...entries.map((e) => e.user ?? ""), ...data.tasks.map((t) => String(t.owner ?? ""))].filter(Boolean));
  const deptStaff = !f.project && !f.client ? await staff(scope.company ? (f.department ? [f.department] : null) : [...(scope.departments ?? [])].filter((d) => !f.department || d === f.department)) : [];
  for (const u of deptStaff) if (u.role?.key !== "SUPER_ADMIN") ids.add(String(u._id));
  if (f.employee) [...ids].forEach((x) => x !== f.employee && ids.delete(x));
  const users: any[] = await User.find({ _id: { $in: [...ids].map(oid) } }).select(`${USER_REF_FIELDS} department role joiningDate status`).populate("role", "name key").populate("department", "name").lean();
  // Own reports (daily updates) only where the viewer sees whole departments.
  const reported = new Map<string, number>();
  if (scope.company || scope.departments?.size) {
    const rows = await DailyUpdate.aggregate([{ $match: { user: { $in: users.map((u) => u._id) }, date: { $gte: startOfDay(range.from), $lte: range.to } } }, { $group: { _id: "$user", h: { $sum: "$totalHours" } } }]);
    for (const r of rows) reported.set(String(r._id), Math.round(r.h * 3600));
  }
  const fullView = (u: any) => scope.company || !!(u.department && scope.departments?.has(String(u.department._id)));

  const rows: PersonReportRow[] = users.map((u) => {
    const id = String(u._id);
    const mine = entries.filter((e) => e.user === id);
    const seconds = mine.reduce((n, e) => n + e.seconds, 0);
    const capacity = fullView(u) && !f.project && !f.client && !f.department ? capacityOf(u, range) : 0;
    const tasks = data.tasks.filter((t) => String(t.owner ?? "") === id);
    const completed = tasks.filter((t) => t.status === "COMPLETED" && inRange(range, ms(t.completedAt)));
    const withDue = completed.filter((t) => t.dueDate);
    const actualCompleted = completed.reduce((n, t) => n + (data.secondsByItem.get(String(t._id)) ?? 0), 0);
    const current = book ? rateAt(book, id, Math.min(now, range.to.getTime())) : null;
    return {
      user: toUserRef(u)!,
      department: u.department ? { id: String(u.department._id), name: u.department.name } : null,
      role: u.role?.name ?? "",
      seconds,
      projectSeconds: mine.filter((e) => e.project).reduce((n, e) => n + e.seconds, 0),
      internalSeconds: mine.filter((e) => !e.project).reduce((n, e) => n + e.seconds, 0),
      capacitySeconds: capacity,
      utilisationPct: capacity ? pct(seconds, capacity) : null,
      daysLogged: new Set(mine.map((e) => format(new Date(e.start), "yyyy-MM-dd"))).size,
      reportedSeconds: fullView(u) ? reported.get(id) ?? null : null,
      tasksCompleted: completed.length,
      completedWithDue: withDue.length,
      onTime: withDue.filter(onTime).length,
      overdueNow: tasks.filter((t) => isOverdue(t, now)).length,
      openTasks: tasks.filter((t) => OPEN_TASK_STATUSES.includes(t.status)).length,
      avgSecondsPerTask: completed.length ? Math.round(actualCompleted / completed.length) : null,
      hourlyCost: book ? current : null,
      cost: costSplit(book, mine).cost,
      unratedSeconds: costSplit(book, mine).unrated,
    };
  }).sort((a, b) => b.seconds - a.seconds || a.user.name.localeCompare(b.user.name));
  return { range: range.label, currency: COMPANY_CURRENCY, rows };
}

/* ------------------------------------------------------------------ */
/* Estimates and delays                                                */
/* ------------------------------------------------------------------ */

/** Within ±20% of the estimate counts as accurate. */
const ACCURATE = 20;

export async function reportEstimates(scope: ReportScope, f: ReportFilterInput): Promise<EstimatesReportDTO> {
  const range = await rangeOf(f);
  const data = await load(scope, f);
  const completed = data.tasks.filter((t) => t.status === "COMPLETED" && inRange(range, ms(t.completedAt)) && (!f.employee || String(t.owner) === f.employee));
  const est = completed.filter((t) => typeof t.estimatedHours === "number" && t.estimatedHours > 0);
  const rows = est.map((t) => {
    const seconds = data.secondsByItem.get(String(t._id)) ?? 0;
    const v = Math.round(((seconds / 3600 - t.estimatedHours) / t.estimatedHours) * 1000) / 10;
    return {
      id: String(t._id), number: t.taskNumber, title: t.title,
      project: t.project ? data.projects.get(String(t.project))?.name ?? null : null,
      department: t.department ? deptName(data, String(t.department)) : null,
      owner: t.owner ? userName(data, String(t.owner)) : null,
      estimatedHours: t.estimatedHours, seconds, variancePct: seconds ? v : null, completedAt: iso(t.completedAt)!,
    };
  }).sort((a, b) => Math.abs(b.variancePct ?? 0) - Math.abs(a.variancePct ?? 0));
  const timed = rows.filter((r) => r.seconds > 0);
  const estimatedHours = timed.reduce((n, r) => n + r.estimatedHours, 0);
  const actualSeconds = timed.reduce((n, r) => n + r.seconds, 0);
  const depts = new Map<string | null, { tasks: number; est: number; actual: number }>();
  for (const t of est) {
    const seconds = data.secondsByItem.get(String(t._id)) ?? 0;
    if (!seconds) continue;
    const k = t.department ? String(t.department) : null;
    const d = depts.get(k) ?? { tasks: 0, est: 0, actual: 0 };
    d.tasks++; d.est += t.estimatedHours; d.actual += seconds;
    depts.set(k, d);
  }
  return {
    range: range.label,
    summary: {
      completed: completed.length, withEstimate: est.length,
      estimatedHours: Math.round(estimatedHours * 10) / 10, actualSeconds,
      variancePct: estimatedHours ? Math.round(((actualSeconds / 3600 - estimatedHours) / estimatedHours) * 1000) / 10 : null,
      accurate: timed.filter((r) => Math.abs(r.variancePct!) <= ACCURATE).length,
      over: timed.filter((r) => r.variancePct! > ACCURATE).length,
      under: timed.filter((r) => r.variancePct! < -ACCURATE).length,
      noTime: rows.length - timed.length,
    },
    byDepartment: [...depts].map(([id, d]) => ({ id, name: deptName(data, id), tasks: d.tasks, estimatedHours: Math.round(d.est * 10) / 10, actualSeconds: d.actual, variancePct: d.est ? Math.round(((d.actual / 3600 - d.est) / d.est) * 1000) / 10 : null })).sort((a, b) => b.tasks - a.tasks),
    rows,
  };
}

export async function reportDelays(scope: ReportScope, f: ReportFilterInput): Promise<DelaysReportDTO> {
  const data = await load(scope, f);
  const now = Date.now();
  const tasks = data.tasks
    .filter((t) => OPEN_TASK_STATUSES.includes(t.status) && (isOverdue(t, now) || t.blocker?.isBlocked) && (!f.employee || String(t.owner) === f.employee))
    .map((t) => ({
      id: String(t._id), number: t.taskNumber, title: t.title,
      project: t.project ? data.projects.get(String(t.project))?.name ?? null : null,
      department: t.department ? deptName(data, String(t.department)) : null,
      owner: t.owner ? userName(data, String(t.owner)) : null,
      status: t.status, dueDate: iso(t.dueDate),
      daysLate: t.dueDate && isOverdue(t, now) ? differenceInCalendarDays(new Date(now), endOfDay(new Date(t.dueDate))) : null,
      blocked: !!t.blocker?.isBlocked, reason: t.blocker?.isBlocked ? t.blocker.reason ?? "" : "",
      seconds: data.secondsByItem.get(String(t._id)) ?? 0,
    }))
    .sort((a, b) => (b.daysLate ?? -1) - (a.daysLate ?? -1));
  const projects = [...data.projects.values()]
    .filter((p) => OPEN_PROJECT_STATUSES.includes(p.status) && p.endDate && endOfDay(new Date(p.endDate)).getTime() < now)
    .filter((p) => !f.project || String(p._id) === f.project)
    .map((p) => {
      const list = data.tasks.filter((t) => String(t.project) === String(p._id) && t.status !== "CANCELLED");
      const done = list.filter((t) => t.status === "COMPLETED").length;
      return {
        id: String(p._id), code: p.code, name: p.name, manager: p.manager?.name ?? null, endDate: iso(p.endDate),
        daysLate: differenceInCalendarDays(new Date(now), endOfDay(new Date(p.endDate))),
        percent: list.length ? Math.round((done / list.length) * 100) : 0,
        open: list.filter((t) => OPEN_TASK_STATUSES.includes(t.status)).length,
      };
    })
    .sort((a, b) => b.daysLate - a.daysLate);
  return { tasks, projects };
}

/* ------------------------------------------------------------------ */
/* Cost rates                                                          */
/* ------------------------------------------------------------------ */

export async function listCostRates(scope: ReportScope): Promise<CostRatesDTO> {
  if (!scope.financials) throw forbidden("You can't see cost rates");
  const deptFilter = scope.company ? {} : { department: { $in: [...(scope.departments ?? [])].map(oid) } };
  const [users, rates] = await Promise.all([
    User.find({ status: "ACTIVE", ...deptFilter }).select(`${USER_REF_FIELDS} employeeId department role`).populate("department", "name").populate("role", "key").sort({ name: 1 }).lean(),
    CostRate.find().sort({ effectiveFrom: -1 }).populate("createdBy", "name").lean(),
  ]) as [any[], any[]];
  const now = Date.now();
  return {
    currency: COMPANY_CURRENCY,
    canEdit: scope.canEditRates,
    rows: users.filter((u) => u.role?.key !== "SUPER_ADMIN").map((u) => {
      const mine = rates.filter((r) => String(r.user) === String(u._id));
      const current = mine.find((r) => new Date(r.effectiveFrom).getTime() <= now) ?? null;
      return {
        user: { ...toUserRef(u)!, employeeId: u.employeeId },
        department: u.department?.name ?? null,
        current: current ? { id: String(current._id), hourlyCost: current.hourlyCost, currency: current.currency, effectiveFrom: iso(current.effectiveFrom)! } : null,
        history: mine.map((r) => ({ id: String(r._id), hourlyCost: r.hourlyCost, currency: r.currency, effectiveFrom: iso(r.effectiveFrom)!, note: r.note ?? "", createdBy: r.createdBy?.name ?? null, createdAt: iso(r.createdAt)! })),
      };
    }),
  };
}

export async function setCostRate(scope: ReportScope, input: CostRateInput): Promise<void> {
  if (!scope.canEditRates) throw forbidden("Only a Super Admin can change cost rates");
  const user: any = await User.findById(input.user).select("name").lean();
  if (!user) throw unprocessable("Choose a person", { user: "Not found" });
  const effectiveFrom = startOfDay(parseISO(input.effectiveFrom));
  const existing: any = await CostRate.findOne({ user: user._id, effectiveFrom }).lean();
  if (existing) {
    await CostRate.updateOne({ _id: existing._id }, { $set: { hourlyCost: input.hourlyCost, note: input.note, currency: COMPANY_CURRENCY } });
  } else {
    await CostRate.create({ user: user._id, hourlyCost: input.hourlyCost, currency: COMPANY_CURRENCY, effectiveFrom, note: input.note, createdBy: oid(scope.user.id) });
  }
  await recordAudit({
    actorId: scope.user.id, action: "cost_rate.set", entityType: "User", entityId: user._id,
    summary: `Set ${user.name}'s cost rate to ${input.hourlyCost} ${COMPANY_CURRENCY}/h from ${input.effectiveFrom}`,
    changes: existing ? { hourlyCost: { from: existing.hourlyCost, to: input.hourlyCost } } : undefined,
  });
}

export async function deleteCostRate(scope: ReportScope, id: string): Promise<void> {
  if (!scope.canEditRates) throw forbidden("Only a Super Admin can change cost rates");
  if (!/^[a-f\d]{24}$/i.test(id)) throw notFound("Rate not found");
  const rate: any = await CostRate.findById(id).populate("user", "name").lean();
  if (!rate) throw notFound("Rate not found");
  await CostRate.deleteOne({ _id: rate._id });
  await recordAudit({ actorId: scope.user.id, action: "cost_rate.delete", entityType: "User", entityId: rate.user?._id, summary: `Removed ${rate.user?.name ?? "a person"}'s cost rate of ${rate.hourlyCost} ${rate.currency}/h from ${format(new Date(rate.effectiveFrom), "yyyy-MM-dd")}` });
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

const h2 = (seconds: number | null | undefined) => (seconds == null ? "" : (seconds / 3600).toFixed(2));
const d10 = (v: string | null | undefined) => (v ? format(new Date(v), "yyyy-MM-dd") : "");
const dt = (v: string | null | undefined) => (v ? format(new Date(v), "yyyy-MM-dd HH:mm") : "");
const amt = (v: number | null | undefined) => (v == null ? "" : v.toFixed(2));

/** The same report as a spreadsheet. Built from the same functions as the screen, so the numbers match. */
/** The rows behind each download, with a file name (no extension) and a title. */
async function reportTable(scope: ReportScope, view: string, f: ReportFilterInput): Promise<{ name: string; title: string; header: string[]; rows: unknown[][] }> {
  const fin = scope.financials;
  const stamp = async () => { const r = await rangeOf(f); return `${r.label.from}_to_${r.label.to}`; };
  const cur = COMPANY_CURRENCY;
  switch (view) {
    case "timesheet": {
      const t = await reportTimesheet(scope, f, true);
      return { name: `timesheet_${await stamp()}`, title: "TIMESHEET REPORT", ...table(
        ["Date", "Start", "End", "Hours", "Person", "Email", "Project code", "Project", "Department", "Type", "Number", "Title", "Entry", "Edited", "Note", ...(fin ? [`Cost (${cur})`] : [])],
        t.items.map((e) => [d10(e.startedAt), dt(e.startedAt), e.endedAt ? dt(e.endedAt) : "running", h2(e.seconds), e.user?.name ?? "", e.user?.email ?? "", e.project?.code ?? "", e.project?.name ?? "Internal (no project)", e.department?.name ?? "", e.source === "TASK" ? "Task" : "Ticket", e.number, e.title, humanize(e.kind), e.edited ? "Yes" : "No", e.note, ...(fin ? [amt(e.cost)] : [])]),
      ) };
    }
    case "projects": {
      const p = await reportProjects(scope, f);
      return { name: `projects_${await stamp()}`, title: "PROJECTS REPORT", ...table(
        ["Code", "Project", "Client", "Manager", "Status", "Start", "Deadline", "First work", "Completed on", "Days late", "Tasks", "Completed", "Open", "Overdue", "Blocked", "Progress %", "Estimated h", "Hours to date", "Hours in range", "Effort variance %", ...(fin ? ["Currency", "Budget", "Dept. estimates", "Labour cost to date", "Labour cost in range", "Margin", "Margin %", "Budget used %", "Unrated hours"] : [])],
        p.rows.map((r) => [r.code, r.name, r.client, r.manager?.name ?? "", humanize(r.status), d10(r.startDate), d10(r.endDate), d10(r.firstWork), d10(r.completedOn), r.daysLate ?? "", r.tasks.total, r.tasks.completed, r.tasks.open, r.tasks.overdue, r.tasks.blocked, r.tasks.percent, r.estimatedHours ?? "", h2(r.secondsToDate), h2(r.secondsInRange), r.effortVariancePct ?? "",
          ...(fin ? (r.money ? [r.money.currency, amt(r.money.budget), amt(r.money.quotations), amt(r.money.costToDate), amt(r.money.costInRange), amt(r.money.margin), r.money.marginPct ?? "", r.money.burnPct ?? "", h2(r.money.unratedSeconds)] : ["", "", "", "", "", "", "", "", ""]) : [])]),
      ) };
    }
    case "project": {
      const r = await reportProject(scope, f.id, f);
      return { name: `project_${r.project.code}_${await stamp()}`, title: "PROJECT REPORT", ...table(
        ["Task", "Title", "Department", "Owner", "Status", "Milestone", "Estimated h", "Logged h", "Variance %", "Start", "Due", "Completed", "Days late", ...(fin && r.project.money ? [`Cost (${cur})`] : [])],
        r.tasks.map((t) => [t.number, t.title, t.department ?? "", t.owner ?? "", humanize(t.status), t.milestone ?? "", t.estimatedHours ?? "", h2(t.seconds), t.variancePct ?? "", d10(t.startDate), d10(t.dueDate), d10(t.completedAt), t.daysLate ?? "", ...(fin && r.project.money ? [amt(t.cost)] : [])]),
      ) };
    }
    case "departments": {
      const d = await reportDepartments(scope, f);
      return { name: `departments_${await stamp()}`, title: "DEPARTMENTS REPORT", ...table(
        ["Department", "People", "Capacity h", "Hours", "Project hours", "Utilisation %", "Tasks completed", "Completed with due date", "On time", "Overdue now", "Estimated h (completed)", "Actual h (completed)", ...(fin ? [`Labour cost (${cur})`] : [])],
        d.rows.map((r) => [r.name, r.people, h2(r.capacitySeconds || null), h2(r.seconds), h2(r.projectSeconds), r.utilisationPct ?? "", r.tasksCompleted, r.completedWithDue, r.onTime, r.overdueNow, r.estimatedOfCompleted ?? "", h2(r.actualOfCompleted), ...(fin ? [amt(r.cost)] : [])]),
      ) };
    }
    case "people": {
      const p = await reportPeople(scope, f);
      return { name: `people_${await stamp()}`, title: "PEOPLE REPORT", ...table(
        ["Employee", "Email", "Department", "Role", "Hours", "Project hours", "Internal hours", "Capacity h", "Utilisation %", "Days with time", "Daily-update hours", "Difference h", "Tasks completed", "On time", "Completed with due date", "Overdue now", "Open tasks", "Avg h per completed task", ...(fin ? [`Hourly cost (${cur})`, `Labour cost (${cur})`] : [])],
        p.rows.map((r) => [r.user.name, r.user.email, r.department?.name ?? "", r.role, h2(r.seconds), h2(r.projectSeconds), h2(r.internalSeconds), h2(r.capacitySeconds || null), r.utilisationPct ?? "", r.daysLogged, h2(r.reportedSeconds), r.reportedSeconds == null ? "" : h2(r.seconds - r.reportedSeconds), r.tasksCompleted, r.onTime, r.completedWithDue, r.overdueNow, r.openTasks, h2(r.avgSecondsPerTask), ...(fin ? [amt(r.hourlyCost), amt(r.cost)] : [])]),
      ) };
    }
    case "estimates": {
      const e = await reportEstimates(scope, f);
      return { name: `estimates_${await stamp()}`, title: "ESTIMATE ACCURACY REPORT", ...table(
        ["Task", "Title", "Project", "Department", "Owner", "Completed", "Estimated h", "Logged h", "Variance %"],
        e.rows.map((r) => [r.number, r.title, r.project ?? "", r.department ?? "", r.owner ?? "", d10(r.completedAt), r.estimatedHours, h2(r.seconds), r.variancePct ?? ""]),
      ) };
    }
    case "delays": {
      const d = await reportDelays(scope, f);
      return { name: `delays_${format(new Date(), "yyyy-MM-dd")}`, title: "DELAYS AND BLOCKERS REPORT", ...table(
        ["Task", "Title", "Project", "Department", "Owner", "Status", "Due", "Days late", "Blocked", "Blocker reason", "Logged h"],
        d.tasks.map((t) => [t.number, t.title, t.project ?? "", t.department ?? "", t.owner ?? "", humanize(t.status), d10(t.dueDate), t.daysLate ?? "", t.blocked ? "Yes" : "No", t.reason, h2(t.seconds)]),
      ) };
    }
    default:
      throw unprocessable("This report can't be downloaded");
  }
}

const table = (header: string[], rows: unknown[][]) => ({ header, rows });

/** A report as CSV (every row, the same filters as on screen). */
export async function reportCsv(scope: ReportScope, view: string, f: ReportFilterInput): Promise<{ filename: string; body: string }> {
  const t = await reportTable(scope, view, f);
  return { filename: `${t.name}.csv`, body: toCsv(t.header, t.rows) };
}

const dayText = (v: string | Date | null | undefined) => (v ? format(new Date(v), "d MMM yyyy") : "—");

/** A report as a styled Excel or PDF file. The project report gets its own layout; the others are their CSV table. */
export async function reportFile(scope: ReportScope, view: string, f: ReportFilterInput, kind: "xlsx" | "pdf"): Promise<{ filename: string; body: Uint8Array; type: string }> {
  let doc: ExportDoc;
  if (view === "project") doc = await projectDoc(scope, f);
  else {
    const t = await reportTable(scope, view, f);
    const r = await rangeOf(f);
    const meta: ExportDoc["meta"] = view === "delays"
      ? [{ label: "As of", value: dayText(new Date()) }]
      : [{ label: "Period", value: `${dayText(r.label.from)} to ${dayText(r.label.to)}` }];
    meta.push({ label: "Rows", value: t.rows.length });
    doc = tableDoc(t.name, t.title, meta, t.header, t.rows);
  }
  if (kind === "xlsx") return { filename: `${doc.name}.xlsx`, body: await toXlsx(doc), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  return { filename: `${doc.name}.pdf`, body: toPdf(doc, format(new Date(), "d MMM yyyy, HH:mm")), type: "application/pdf" };
}

const OPEN_WORK = ["IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED"];
const PLANNED_WORK = ["BACKLOG", "TODO"];

/** "Completed: A; B. In progress: C." for one department's tasks, longest lists cut short. */
function activitiesText(tasks: { title: string; status: string }[]): string {
  const part = (label: string, list: { title: string }[]) => {
    if (!list.length) return "";
    const shown = list.slice(0, 15).map((t) => t.title.trim()).join("; ");
    return `${label}: ${shown}${list.length > 15 ? `; and ${list.length - 15} more` : ""}.`;
  };
  return [
    part("Completed", tasks.filter((t) => t.status === "COMPLETED")),
    part("In progress", tasks.filter((t) => OPEN_WORK.includes(t.status))),
    part("On hold", tasks.filter((t) => t.status === "ON_HOLD")),
    part("Planned", tasks.filter((t) => PLANNED_WORK.includes(t.status))),
  ].filter(Boolean).join("\n");
}

/**
 * The project report as a work report: details with the hours of each work area (department), the work
 * areas with what was done in each, then the team, milestones, tasks and tickets. Hours are logged to date.
 * Money is left out: these files are often shared outside the team.
 */
async function projectDoc(scope: ReportScope, f: ReportFilterInput): Promise<ExportDoc> {
  const r = await reportProject(scope, f.id, f);
  const p = r.project;
  const H = (s: number) => Math.round(s / 36) / 100;
  const live = r.tasks.filter((t) => t.status !== "CANCELLED");
  const areaHours = r.departments.reduce((n, d) => n + d.secondsToDate, 0);
  const totalSeconds = Math.max(areaHours, p.secondsToDate);

  const meta: ExportDoc["meta"] = [
    { label: "Project", value: `${p.code} · ${p.name}` },
    { label: "Client", value: p.client || "—" },
    { label: "Project Manager", value: p.manager?.name ?? "—" },
    { label: "Status", value: humanize(p.status === "COMPLETED" ? "CLOSED" : p.status) },
    { label: "Schedule", value: `${dayText(p.startDate)} to ${dayText(p.endDate)}${p.completedOn ? ` (closed ${dayText(p.completedOn)})` : p.daysLate && p.daysLate > 0 ? ` (${p.daysLate} days late)` : ""}` },
    { label: "Progress", value: `${p.tasks.percent}% · ${p.tasks.completed} of ${p.tasks.total - p.tasks.cancelled} tasks completed` },
    ...(p.partial ? [{ label: "Note", value: "Covers only the work of your departments" }] : []),
    { label: "Estimated Hours", value: p.estimatedHours == null ? "—" : hoursFigure(p.estimatedHours), right: true },
    ...r.departments.map((d) => ({ label: `${d.name} Hours`, value: hoursFigure(H(d.secondsToDate)), right: true })),
    { label: "Total Hours", value: hoursFigure(H(totalSeconds)), right: true },
  ];

  const tables: ExportTable[] = [{
    heading: "Work summary",
    columns: [
      { header: "No.", width: 5, align: "center" },
      { header: "Work Area", width: 18 },
      { header: "Detailed Activities", width: 62 },
      { header: "Estimated", width: 8, hours: true },
      { header: "Hours", width: 8, hours: true },
    ],
    rows: r.departments.map((d, i) => {
      const mine = live.filter((t) => (t.department ?? null) === (d.id ? d.name : null));
      return [i + 1, d.name, activitiesText(mine) || (d.secondsToDate ? "Ticket and support work." : "—"), d.estimatedHours, H(d.secondsToDate)];
    }),
    total: { label: "TOTAL HOURS", values: [p.estimatedHours, H(areaHours)] },
  }];

  if (r.people.length) tables.push({
    heading: "Team",
    columns: [
      { header: "No.", width: 5, align: "center" },
      { header: "Team Member", width: 26 },
      { header: "Department", width: 22 },
      { header: "Tasks Completed", width: 12, align: "center" },
      { header: "Estimated", width: 10, hours: true },
      { header: "Hours", width: 10, hours: true },
    ],
    rows: r.people.map((x, i) => [i + 1, x.name, x.department ?? "—", `${x.tasks.completed}/${x.tasks.total}`, x.estimatedHours, H(x.secondsToDate)]),
    total: { label: "TOTAL HOURS", values: [H(r.people.reduce((n, x) => n + x.secondsToDate, 0))] },
  });

  if (r.milestones.length) tables.push({
    heading: "Milestones",
    columns: [
      { header: "No.", width: 5, align: "center" },
      { header: "Milestone", width: 34 },
      { header: "Status", width: 12 },
      { header: "Due", width: 12 },
      { header: "Completed", width: 12 },
      { header: "Tasks Done", width: 10, align: "center" },
      { header: "Hours", width: 9, hours: true },
    ],
    rows: r.milestones.map((m, i) => [i + 1, m.title, humanize(m.status), dayText(m.dueDate), dayText(m.completedAt), `${m.completed}/${m.tasks}`, H(m.seconds)]),
  });

  if (r.tasks.length) tables.push({
    heading: "Task details",
    columns: [
      { header: "No.", width: 5, align: "center" },
      { header: "Task", width: 10 },
      { header: "Title", width: 34 },
      { header: "Department", width: 15 },
      { header: "Owner", width: 15 },
      { header: "Status", width: 12 },
      { header: "Due", width: 11 },
      { header: "Completed", width: 11 },
      { header: "Estimated", width: 9, hours: true },
      { header: "Hours", width: 8, hours: true },
    ],
    rows: r.tasks.map((t, i) => [i + 1, t.number, t.title, t.department ?? "—", t.owner ?? "—", humanize(t.status), dayText(t.dueDate), dayText(t.completedAt), t.estimatedHours, H(t.seconds)]),
    total: { label: "TOTAL TASK HOURS", values: [H(r.tasks.reduce((n, t) => n + t.seconds, 0))] },
  });

  if (r.tickets.length) tables.push({
    heading: "Tickets",
    columns: [
      { header: "No.", width: 5, align: "center" },
      { header: "Ticket", width: 12 },
      { header: "Title", width: 60 },
      { header: "Status", width: 16 },
      { header: "Hours", width: 9, hours: true },
    ],
    rows: r.tickets.map((t, i) => [i + 1, t.number, t.title, humanize(t.status), H(t.seconds)]),
    total: { label: "TOTAL TICKET HOURS", values: [H(r.tickets.reduce((n, t) => n + t.seconds, 0))] },
  });

  const name = `project_${p.code}_report_${format(new Date(), "yyyy-MM-dd")}`;
  return { name, title: `${p.name.toUpperCase()} – PROJECT WORK REPORT`, meta, tables };
}

