/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import type { CurrentUser } from "@/lib/auth/current-user";
import { hasPermission } from "@/lib/permissions";
import { AccessRequest, Client, Department, DuplicateReview, Notification, PMAssignment, Project, ProjectDepartment, SeenItem, Task, Ticket, User } from "@/models";
import { hasModule } from "@/lib/modules";
import { accessContext, projectVisibilityFilter, taskReviewFilter, taskVisibilityFilter } from "./access";
import { clientVisibilityFilter } from "./client-access";
import { latest, newRecordsSince, type SeenKind } from "./seen.service";
import { employeeVisibilityFilter, oid, visibleDepartmentIds, type Filter } from "./scope";
import { ticketTriageFilter } from "./ticket-access";
import type { Attention } from "@/types/dto";

/** Number of items waiting on the caller, keyed by sidebar href. Items with nothing waiting are omitted. */
export type NavCounts = Record<string, number>;

/**
 * Counts what needs the caller's attention (not totals), so a badge means "go and look":
 *   /tickets          tickets assigned to me and not started, my tickets awaiting my clarification,
 *                     and (managers) new tickets waiting in their triage queue.
 *   /tickets/reviews  reviews waiting for me to decide.
 *   /clients          newly added clients not opened yet; (admins) possible duplicate clients waiting for a decision.
 *   /employees        newly added employees not opened yet.
 *   /departments      newly added departments not opened yet.
 *   /projects         also: newly added projects not opened yet.
 *   /projects         handovers waiting for me to accept, handovers of mine that were rejected, department work plans
 *                     I must write (heads) or review / distribute (Project Managers).
 *   /clients          also: requests waiting for a Project Manager's approval.
 *   /my-tasks         tasks assigned to me that I haven't started, or that came back with changes.
 *   /tasks            tasks submitted for review that I may verify.
 *   /notifications    unread notifications.
 */
const ACTIVE_PROJECT: Filter = { status: { $nin: ["DRAFT", "HANDOVER_PENDING", "CANCELLED", "COMPLETED"] }, isArchived: { $ne: true } };

/** Department work plans waiting on this person: to write (heads) or to review and hand out (Project Managers). */
async function workPlanProjects(user: CurrentUser, out: Map<string, Date>, why?: Map<string, Attention>): Promise<void> {
  const mark = (id: unknown, at: Date | undefined) => { latest(out, id, at); why?.set(String(id), "WORK_PLAN"); };
  const me = oid(user.id);
  const live = { "review.status": { $ne: "REJECTED" as const } };
  if (user.role === "DEPARTMENT_HEAD" || user.role === "TEAM_LEADER") {
    const headed = user.role === "DEPARTMENT_HEAD" ? (await Department.find({ head: me }).select("_id").lean()).map((d) => d._id) : [];
    const rows: any[] = await ProjectDepartment.find({ ...live, $or: [{ head: me }, ...(headed.length ? [{ head: null, department: { $in: headed } }] : [])] }).select("project workPlan updatedAt").lean();
    const open = new Set((await Project.find({ _id: { $in: rows.map((r) => r.project) }, ...ACTIVE_PROJECT }).select("_id").lean()).map((p) => String(p._id)));
    for (const r of rows.filter((r) => open.has(String(r.project)) && (!r.workPlan?.status || r.workPlan.status === "DRAFT" || (r.workPlan.status === "APPROVED" && r.workPlan.delegated && r.workPlan.deliverables?.some((d: any) => !d.task))))) mark(r.project, r.updatedAt);
  }
  if (user.role === "PROJECT_MANAGER" || user.role === "SUPER_ADMIN") {
    const projects = await Project.find({ ...ACTIVE_PROJECT, ...(user.role === "SUPER_ADMIN" ? {} : { manager: me }) }).select("_id").lean();
    const due: any[] = await ProjectDepartment.find({ ...live, project: { $in: projects.map((p) => p._id) }, $or: [{ "workPlan.status": "PENDING_PM_APPROVAL" }, { "workPlan.status": "APPROVED", "workPlan.deliverables": { $elemMatch: { task: null } } }] }).select("project updatedAt").lean();
    for (const r of due) mark(r.project, r.updatedAt);
  }
}

const LIMIT = 300;
type Row = { _id: unknown; updatedAt?: Date };

/** Items that count on a badge, with their latest change and why (before "already opened" is taken off). */
type Reasoned = { changes: Map<string, Date>; why: Map<string, Attention> };
const reasoned = (): Reasoned => ({ changes: new Map(), why: new Map() });
function add(r: Reasoned, id: unknown, at: Date | undefined, why: Attention) {
  latest(r.changes, id, at);
  r.why.set(String(id), why);
}

/** Of `r`, the items this user hasn't opened since their last change (only among `ids`, when given), and why. */
async function unseen(userId: string, kind: SeenKind, r: Reasoned, ids?: string[]): Promise<Map<string, Attention>> {
  const out = new Map<string, Attention>();
  const wanted = ids ? [...r.changes].filter(([id]) => ids.includes(id)) : [...r.changes];
  if (!wanted.length) return out;
  const seen = await SeenItem.find({ user: oid(userId), kind, entity: { $in: wanted.map(([id]) => oid(id)) } }).select("entity at").lean();
  const at = new Map(seen.map((x) => [String(x.entity), x.at.getTime()]));
  for (const [id, changed] of wanted) if ((at.get(id) ?? 0) < changed.getTime()) out.set(id, r.why.get(id) ?? "NEW");
  return out;
}

type NewKind = "clients" | "employees" | "departments" | "projects";

/**
 * Records someone else added that this user can see and hasn't opened. Newest first, capped like the other counts.
 * `only` limits the work to the kinds asked for.
 */
async function newRecords(user: CurrentUser, only?: NewKind[]): Promise<Record<NewKind, Reasoned>> {
  const me = oid(user.id);
  const since = await newRecordsSince(user.id);
  const fresh: Filter = { createdAt: { $gt: since }, createdBy: { $ne: me } };
  const want = (k: NewKind) => !only || only.includes(k);
  const rows = async (model: any, scope: Filter, extra: Filter) => {
    const found: any[] = await model.find({ $and: [scope, fresh, extra] }).select("createdAt").sort({ createdAt: -1 }).limit(LIMIT).lean();
    const out = reasoned();
    for (const r of found) add(out, r._id, r.createdAt, "NEW");
    return out;
  };
  const departmentScope = async (): Promise<Filter> => {
    const ids = await visibleDepartmentIds(user);
    return ids ? { _id: { $in: ids } } : {};
  };
  const [clients, employees, departments, projects] = await Promise.all([
    want("clients") && hasPermission(user, "client:read") && hasModule(user.modules, "clients") ? rows(Client, await clientVisibilityFilter(user), { status: { $ne: "ARCHIVED" } }) : reasoned(),
    want("employees") && hasPermission(user, "employee:read") && hasModule(user.modules, "employees") ? rows(User, await employeeVisibilityFilter(user), { _id: { $ne: me }, status: "ACTIVE" }) : reasoned(),
    want("departments") && hasPermission(user, "department:read") && hasModule(user.modules, "departments") ? rows(Department, await departmentScope(), { status: "ACTIVE" }) : reasoned(),
    want("projects") && hasPermission(user, "project:read") && hasModule(user.modules, "projects") ? rows(Project, projectVisibilityFilter(await accessContext(user)), { status: { $nin: ["DRAFT", "CANCELLED"] }, isArchived: { $ne: true } }) : reasoned(),
  ]);
  return { clients, employees, departments, projects };
}

/** Projects badge: handovers to accept or that came back, department work plans, new projects. Action wins over "new". */
async function projectAttention(user: CurrentUser): Promise<Reasoned> {
  const me = oid(user.id);
  const r = reasoned();
  const [pending, rejected, added] = await Promise.all([
    user.role === "PROJECT_MANAGER" ? PMAssignment.find({ isCurrent: true, status: "PENDING", primaryPm: me }).select("project updatedAt").lean() : [],
    hasPermission(user, "project:handover") ? PMAssignment.find({ isCurrent: true, status: "REJECTED", ...(user.role === "SUPER_ADMIN" ? {} : { nominatedBy: me }) }).select("project updatedAt").lean() : [],
    newRecords(user, ["projects"]),
    workPlanProjects(user, r.changes, r.why),
  ]);
  for (const [id, at] of added.projects.changes) { latest(r.changes, id, at); if (!r.why.has(id)) r.why.set(id, "NEW"); }
  for (const a of rejected) add(r, a.project, a.updatedAt, "HANDOVER_REJECTED");
  for (const a of pending) add(r, a.project, a.updatedAt, "HANDOVER");
  return r;
}

/**
 * Tasks: assigned to me and not started / sent back with changes (My Tasks badge), waiting for me to verify
 * (All Tasks badge), waiting for my review decision (Review queue badge).
 */
async function taskAttention(user: CurrentUser): Promise<{ mine: Reasoned; verify: Reasoned; reviews: Reasoned }> {
  const out = { mine: reasoned(), verify: reasoned(), reviews: reasoned() };
  if (!hasPermission(user, "task:read")) return out;
  const me = oid(user.id);
  const ctx = await accessContext(user);
  const k = (filter: Filter): Promise<any[]> => Task.find(filter).select("updatedAt status").limit(LIMIT).lean();
  const [mine, verify, reviews] = await Promise.all([
    k({ owner: me, status: { $in: ["TODO", "CHANGES_REQUESTED"] } }),
    hasPermission(user, "task:review") ? k({ $and: [taskVisibilityFilter(ctx), { status: "IN_REVIEW", owner: { $ne: me } }] }) : [],
    hasPermission(user, "ticket:create") ? k({ $and: [taskReviewFilter(ctx), { status: "IN_REVIEW" }] }) : [],
  ]);
  for (const t of mine) add(out.mine, t._id, t.updatedAt, t.status === "CHANGES_REQUESTED" ? "CHANGES_REQUESTED" : "ASSIGNED");
  for (const t of verify) add(out.verify, t._id, t.updatedAt, "TO_REVIEW");
  for (const t of reviews) add(out.reviews, t._id, t.updatedAt, "TO_REVIEW");
  return out;
}

/** Tickets whose review is waiting for this user's decision (Review queue badge). */
async function ticketReviewAttention(user: CurrentUser, triage: Filter | null): Promise<Reasoned> {
  const r = reasoned();
  if (!hasPermission(user, "ticket:create")) return r;
  const me = oid(user.id);
  const admin = user.role === "SUPER_ADMIN";
  const rows: Row[] = await Ticket.find({ reviewStatus: "PENDING", status: { $ne: "DRAFT" }, ...(admin ? {} : { $or: [{ assignedReviewer: me, reviewApprovals: { $ne: me } }, { coReviewers: me, reviewApprovals: { $ne: me } }, { assignedReviewer: null, createdBy: me, reviewApprovals: { $ne: me } }, ...(triage ? [triage] : [])] }) }).select("updatedAt").limit(LIMIT).lean();
  for (const t of rows) add(r, t._id, t.updatedAt, "TO_REVIEW");
  return r;
}

/* ---- Row labels for the lists. Each uses the same rule as its sidebar badge, so a badge always has rows behind it. */

export async function unseenProjects(user: CurrentUser, ids: string[]) {
  return unseen(user.id, "project", await projectAttention(user), ids);
}

/** Any task list: the reasons from all three task badges (a task sent back to me first, then reviews, then new). */
export async function unseenTasks(user: CurrentUser, ids: string[]) {
  const { mine, verify, reviews } = await taskAttention(user);
  const merged = reasoned();
  for (const r of [mine, reviews, verify]) for (const [id, at] of r.changes) if (!merged.why.has(id) || r.why.get(id) === "CHANGES_REQUESTED") add(merged, id, at, r.why.get(id)!);
  return unseen(user.id, "task", merged, ids);
}

export async function unseenTicketReviews(user: CurrentUser, ids: string[]) {
  const triage = hasPermission(user, "ticket:manage") ? await ticketTriageFilter(user) : null;
  return unseen(user.id, "ticket", await ticketReviewAttention(user, triage), ids);
}

export async function unseenNewRecords(user: CurrentUser, kind: "clients" | "employees" | "departments", ids: string[]) {
  const seenKind: Record<typeof kind, SeenKind> = { clients: "client", employees: "employee", departments: "department" };
  return unseen(user.id, seenKind[kind], (await newRecords(user, [kind]))[kind], ids);
}

export async function navCounts(user: CurrentUser): Promise<NavCounts> {
  // Every page load asks for these counts, so this is where a new month is noticed even if nobody opens a project
  // or task list (at most every 10 minutes; never throws). Imported lazily: that service builds on this one.
  await import("./recurring-service.service").then((m) => m.sweepRecurringServices()).catch((err) => console.error("[recurring] sweep failed", err));
  const me = oid(user.id);
  const manager = hasPermission(user, "ticket:manage");
  const canTickets = hasPermission(user, "ticket:create");
  const triage: Filter | null = manager ? await ticketTriageFilter(user) : null;
  const t = (filter: Filter) => Ticket.find(filter).select("updatedAt").limit(LIMIT).lean() as Promise<Row[]>;

  const handoverChanges = new Map<string, Date>();
  const [ticketRows, ticketReviews, duplicates, pending, projects, tasks, unread, added, accessWaiting] = await Promise.all([
    Promise.all([
      canTickets ? t({ assignee: me, status: "ASSIGNED" }) : [],
      canTickets ? t({ assignee: me, status: "IN_PROGRESS", reviewStatus: "CHANGES_REQUESTED" }) : [],
      canTickets ? t({ createdBy: me, status: "PENDING_CLARIFICATION" }) : [],
      triage ? t({ ...triage, status: { $in: ["PENDING_APPROVAL", "UNASSIGNED"] } }) : [],
    ]),
    ticketReviewAttention(user, triage),
    hasPermission(user, "client:manage") ? DuplicateReview.countDocuments({ status: "OPEN" }) : 0,
    user.role === "PROJECT_MANAGER" ? PMAssignment.find({ isCurrent: true, status: "PENDING", primaryPm: me }).select("project updatedAt").lean() : [],
    projectAttention(user),
    taskAttention(user),
    Notification.countDocuments({ recipient: me, readAt: null }),
    newRecords(user, ["clients", "employees", "departments"]),
    hasPermission(user, "access:approve") ? AccessRequest.countDocuments({ status: "PENDING" }) : 0,
  ]);
  for (const a of pending) latest(handoverChanges, a.project, a.updatedAt);
  const ticketChanges = reasoned();
  for (const r of ticketRows.flat()) latest(ticketChanges.changes, r._id, r.updatedAt);
  const handovers = reasoned();
  for (const [id, at] of handoverChanges) latest(handovers.changes, id, at);

  // A ticket counted by several rules is one item. Opening an item removes it until it changes again.
  const n = async (kind: SeenKind, r: Reasoned) => (await unseen(user.id, kind, r)).size;
  const [ticketCount, reviews, taskReviews, myTasks, verify, projectCount, handoverCount, newClients, newEmployees, newDepartments] = await Promise.all([
    n("ticket", ticketChanges),
    n("ticket", ticketReviews),
    n("task", tasks.reviews),
    n("task", tasks.mine),
    n("task", tasks.verify),
    n("project", projects),
    n("project", handovers),
    n("client", added.clients),
    n("employee", added.employees),
    n("department", added.departments),
  ]);

  const raw: NavCounts = {
    "/tickets": ticketCount,
    "/tickets/reviews": reviews + taskReviews,
    "/clients": duplicates + handoverCount + newClients,
    "/employees": newEmployees,
    "/departments": newDepartments,
    "/access-requests": accessWaiting,
    "/projects": projectCount,
    "/my-tasks": myTasks,
    "/tasks": verify,
    "/notifications": unread,
  };
  return Object.fromEntries(Object.entries(raw).filter(([, n]) => n > 0));
}
