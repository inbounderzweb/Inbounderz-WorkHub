/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import type { CurrentUser } from "@/lib/auth/current-user";
import { hasPermission } from "@/lib/permissions";
import { AccessRequest, Client, Department, DuplicateReview, Notification, PMAssignment, Project, ProjectDepartment, Task, Ticket, User } from "@/models";
import { hasModule } from "@/lib/modules";
import { accessContext, projectVisibilityFilter, taskReviewFilter, taskVisibilityFilter } from "./access";
import { clientVisibilityFilter } from "./client-access";
import { countUnseen, latest, newRecordsSince } from "./seen.service";
import { employeeVisibilityFilter, oid, visibleDepartmentIds, type Filter } from "./scope";
import { ticketTriageFilter } from "./ticket-access";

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
async function workPlanProjects(user: CurrentUser, out: Map<string, Date>): Promise<void> {
  const me = oid(user.id);
  const live = { "review.status": { $ne: "REJECTED" as const } };
  if (user.role === "DEPARTMENT_HEAD" || user.role === "TEAM_LEADER") {
    const headed = user.role === "DEPARTMENT_HEAD" ? (await Department.find({ head: me }).select("_id").lean()).map((d) => d._id) : [];
    const rows: any[] = await ProjectDepartment.find({ ...live, $or: [{ head: me }, ...(headed.length ? [{ head: null, department: { $in: headed } }] : [])] }).select("project workPlan updatedAt").lean();
    const open = new Set((await Project.find({ _id: { $in: rows.map((r) => r.project) }, ...ACTIVE_PROJECT }).select("_id").lean()).map((p) => String(p._id)));
    for (const r of rows.filter((r) => open.has(String(r.project)) && (!r.workPlan?.status || r.workPlan.status === "DRAFT" || (r.workPlan.status === "APPROVED" && r.workPlan.delegated && r.workPlan.deliverables?.some((d: any) => !d.task))))) latest(out, r.project, r.updatedAt);
  }
  if (user.role === "PROJECT_MANAGER" || user.role === "SUPER_ADMIN") {
    const projects = await Project.find({ ...ACTIVE_PROJECT, ...(user.role === "SUPER_ADMIN" ? {} : { manager: me }) }).select("_id").lean();
    const due: any[] = await ProjectDepartment.find({ ...live, project: { $in: projects.map((p) => p._id) }, $or: [{ "workPlan.status": "PENDING_PM_APPROVAL" }, { "workPlan.status": "APPROVED", "workPlan.deliverables": { $elemMatch: { task: null } } }] }).select("project updatedAt").lean();
    for (const r of due) latest(out, r.project, r.updatedAt);
  }
}

const LIMIT = 300;
type Row = { _id: unknown; updatedAt?: Date };
const changes = (rows: Row[], into = new Map<string, Date>()) => { for (const r of rows) latest(into, r._id, r.updatedAt); return into; };

/**
 * Records someone else added that this user can see and hasn't opened. Newest first, capped like the other counts.
 */
async function newRecords(user: CurrentUser) {
  const me = oid(user.id);
  const since = await newRecordsSince(user.id);
  const fresh: Filter = { createdAt: { $gt: since }, createdBy: { $ne: me } };
  const rows = async (model: any, scope: Filter, extra: Filter) => {
    const found: any[] = await model.find({ $and: [scope, fresh, extra] }).select("createdAt").sort({ createdAt: -1 }).limit(LIMIT).lean();
    const out = new Map<string, Date>();
    for (const r of found) latest(out, r._id, r.createdAt);
    return out;
  };
  const none = new Map<string, Date>();
  const departmentScope = async (): Promise<Filter> => {
    const ids = await visibleDepartmentIds(user);
    return ids ? { _id: { $in: ids } } : {};
  };
  const [clients, employees, departments, projects] = await Promise.all([
    hasPermission(user, "client:read") && hasModule(user.modules, "clients") ? rows(Client, await clientVisibilityFilter(user), { status: { $ne: "ARCHIVED" } }) : none,
    hasPermission(user, "employee:read") && hasModule(user.modules, "employees") ? rows(User, await employeeVisibilityFilter(user), { _id: { $ne: me }, status: "ACTIVE" }) : none,
    hasPermission(user, "department:read") && hasModule(user.modules, "departments") ? rows(Department, await departmentScope(), { status: "ACTIVE" }) : none,
    hasPermission(user, "project:read") && hasModule(user.modules, "projects") ? rows(Project, projectVisibilityFilter(await accessContext(user)), { status: { $nin: ["DRAFT", "CANCELLED"] }, isArchived: { $ne: true } }) : none,
  ]);
  return { clients, employees, departments, projects };
}

export async function navCounts(user: CurrentUser): Promise<NavCounts> {
  const me = oid(user.id);
  const admin = user.role === "SUPER_ADMIN";
  const manager = hasPermission(user, "ticket:manage");
  const canTickets = hasPermission(user, "ticket:create");
  const triage: Filter | null = manager ? await ticketTriageFilter(user) : null;
  const canTasks = hasPermission(user, "task:read");
  const ctx = canTasks ? await accessContext(user) : null;
  const taskScope = ctx ? taskVisibilityFilter(ctx) : null;
  const t = (filter: Filter) => Ticket.find(filter).select("updatedAt").limit(LIMIT).lean() as Promise<Row[]>;
  const k = (filter: Filter) => Task.find(filter).select("updatedAt").limit(LIMIT).lean() as Promise<Row[]>;

  const projectChanges = new Map<string, Date>();
  const handoverChanges = new Map<string, Date>();
  const [ticketRows, reviewRows, duplicates, pending, rejected, , myTaskRows, verifyRows, unread, taskReviewRows] = await Promise.all([
    Promise.all([
      canTickets ? t({ assignee: me, status: "ASSIGNED" }) : [],
      canTickets ? t({ assignee: me, status: "IN_PROGRESS", reviewStatus: "CHANGES_REQUESTED" }) : [],
      canTickets ? t({ createdBy: me, status: "PENDING_CLARIFICATION" }) : [],
      triage ? t({ ...triage, status: { $in: ["PENDING_APPROVAL", "UNASSIGNED"] } }) : [],
    ]),
    canTickets
      ? t({ reviewStatus: "PENDING", status: { $ne: "DRAFT" }, ...(admin ? {} : { $or: [{ assignedReviewer: me, reviewApprovals: { $ne: me } }, { coReviewers: me, reviewApprovals: { $ne: me } }, { assignedReviewer: null, createdBy: me, reviewApprovals: { $ne: me } }, ...(triage ? [triage] : [])] }) })
      : [],
    hasPermission(user, "client:manage") ? DuplicateReview.countDocuments({ status: "OPEN" }) : 0,
    user.role === "PROJECT_MANAGER" ? PMAssignment.find({ isCurrent: true, status: "PENDING", primaryPm: me }).select("project updatedAt").lean() : [],
    hasPermission(user, "project:handover") ? PMAssignment.find({ isCurrent: true, status: "REJECTED", ...(admin ? {} : { nominatedBy: me }) }).select("project updatedAt").lean() : [],
    workPlanProjects(user, projectChanges),
    canTasks ? k({ owner: me, status: { $in: ["TODO", "CHANGES_REQUESTED"] } }) : [],
    taskScope && hasPermission(user, "task:review") ? k({ $and: [taskScope, { status: "IN_REVIEW", owner: { $ne: me } }] }) : [],
    Notification.countDocuments({ recipient: me, readAt: null }),
    // Tasks waiting for this user's review decision also count on the Review queue.
    ctx && canTickets ? k({ $and: [taskReviewFilter(ctx), { status: "IN_REVIEW" }] }) : [],
  ]);
  for (const a of pending) latest(handoverChanges, a.project, a.updatedAt);
  for (const a of [...pending, ...rejected]) latest(projectChanges, a.project, a.updatedAt);

  const added = await newRecords(user);
  // A new project that also needs action is one item.
  for (const [id, at] of added.projects) latest(projectChanges, id, at);
  const [newClients, newEmployees, newDepartments, accessWaiting] = await Promise.all([
    countUnseen(user.id, "client", added.clients),
    countUnseen(user.id, "employee", added.employees),
    countUnseen(user.id, "department", added.departments),
    hasPermission(user, "access:approve") ? AccessRequest.countDocuments({ status: "PENDING" }) : 0,
  ]);

  // A ticket counted by several rules is one item. Opening an item removes it until it changes again.
  const [tickets, reviews, taskReviews, myTasks, verify, projects, handovers] = await Promise.all([
    countUnseen(user.id, "ticket", changes(ticketRows.flat())),
    countUnseen(user.id, "ticket", changes(reviewRows)),
    countUnseen(user.id, "task", changes(taskReviewRows)),
    countUnseen(user.id, "task", changes(myTaskRows)),
    countUnseen(user.id, "task", changes(verifyRows)),
    countUnseen(user.id, "project", projectChanges),
    countUnseen(user.id, "project", handoverChanges),
  ]);

  const raw: NavCounts = {
    "/tickets": tickets,
    "/tickets/reviews": reviews + taskReviews,
    "/clients": duplicates + handovers + newClients,
    "/employees": newEmployees,
    "/departments": newDepartments,
    "/access-requests": accessWaiting,
    "/projects": projects,
    "/my-tasks": myTasks,
    "/tasks": verify,
    "/notifications": unread,
  };
  return Object.fromEntries(Object.entries(raw).filter(([, n]) => n > 0));
}
