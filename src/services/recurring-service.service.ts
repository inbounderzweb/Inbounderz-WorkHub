import "server-only";
import type { Types } from "mongoose";
import type { z } from "zod";
import type { CurrentUser } from "@/lib/auth/current-user";
import { forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { hasPermission } from "@/lib/permissions";
import type { TaskPriority, TaskStatus } from "@/lib/constants";
import {
  addMonths,
  comparePeriods,
  instanceTitle,
  lastPeriodOf,
  monthState,
  periodIndex,
  periodLabel,
  periodOf,
  periodsDue,
  recurringProgress,
  scheduleFor,
  type RecurringDurationType,
  type RecurringStatus,
} from "@/lib/recurring";
import type { createRecurringServiceSchema, recurringActionSchema, updateRecurringServiceSchema } from "@/lib/validations/recurring";
import { Attachment, DailyUpdate, Department, Notification, Project, ProjectDepartment, ProjectService, RecurringService, RequirementDispatch, SeenItem, Task, TaskActivity, TaskComment, Ticket } from "@/models";
import type { RecurringMonthDTO, RecurringServiceDetailDTO, RecurringServiceDTO } from "@/types/dto";
import { accessContext, canManageProject, canViewProject } from "./access";
import { DEPT_REF_FIELDS, iso, toDepartmentRef, toUserRef, USER_REF_FIELDS } from "./mappers";
import { refreshProjectProgress } from "./progress.service";
import { oid } from "./scope";
import { generateTaskNumber, resolveOwner } from "./task.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

type CreateInput = z.output<typeof createRecurringServiceSchema>;
type UpdateInput = z.output<typeof updateRecurringServiceSchema>;
type ActionInput = z.output<typeof recurringActionSchema>;

const CLOSED_PROJECT = ["COMPLETED", "CANCELLED"];
/** A month nobody has touched yet: safe to re-time, reassign, hold or cancel without losing work. */
const NOT_STARTED: TaskStatus[] = ["BACKLOG", "TODO", "ON_HOLD"];
const notStarted = { status: { $in: NOT_STARTED }, "timer.running": { $ne: true }, "timer.totalSeconds": { $in: [0, null] } };
/** Tag on months put on hold by a pause, so resuming only releases those (not ones a person held). */
const PAUSE_TAG = "recurring-paused";

const s = (v: unknown): string =>
  !v ? "" : typeof v === "object" && "_id" in (v as object) ? String((v as { _id: unknown })._id) : String(v);
const startOf = (d: string) => new Date(`${d}T00:00:00.000Z`);
const endOf = (d: string) => new Date(`${d}T23:59:59.000Z`);

type ActivityAction = "CREATED" | "UPDATED" | "STATUS_CHANGED" | "ASSIGNED";
async function log(task: { _id: Types.ObjectId; project?: unknown }, actor: unknown, action: ActivityAction, message: string, from: unknown = null, to: unknown = null) {
  await TaskActivity.create({ task: task._id, project: (task.project ?? null) as Types.ObjectId | null, actor: actor as Types.ObjectId, action, message, from, to });
}

/* ------------------------------------------------------------------ */
/* Generation                                                          */
/* ------------------------------------------------------------------ */

/**
 * Creates the months that are due and don't exist yet. Idempotent: the period list comes from
 * `generatedThrough`, and the unique (recurringService, period) index rejects a month that a parallel
 * run already created, so running it twice never makes two tasks for one month.
 *
 * Returns the months created. Stops (and ends the service) once its project is closed.
 */
export async function generateMonths(serviceId: Types.ObjectId | string, now: Date = new Date()): Promise<{ id: string; period: string; owner: string | null }[]> {
  const svc: any = await RecurringService.findById(serviceId).lean();
  if (!svc || svc.status !== "ACTIVE") return [];
  const project: any = await Project.findById(svc.project).select("name code status isArchived approvalMode manager").lean();
  if (!project) return [];
  if (CLOSED_PROJECT.includes(project.status)) {
    await endService(svc, null, "ENDED", `Project ${project.status === "COMPLETED" ? "closed" : "cancelled"}`);
    return [];
  }
  if (project.isArchived) return [];

  const due = periodsDue(svc, periodOf(now));
  if (!due.length) return [];

  // The configured owner must still be eligible; otherwise the month is left for the department head to assign.
  let owner: { _id: Types.ObjectId; name: string } | null = null;
  if (svc.owner) {
    try {
      owner = (await resolveOwner(project._id, s(svc.owner), s(svc.department), s(svc.createdBy))) as any;
    } catch {
      owner = null;
    }
  }

  const created: { id: string; period: string; owner: string | null }[] = [];
  for (const period of due) {
    const sched = scheduleFor(period, svc);
    let task: any;
    try {
      task = await Task.create({
        taskNumber: await generateTaskNumber(),
        title: instanceTitle(svc.title, period),
        description: svc.instructions ?? "",
        project: project._id,
        department: svc.department,
        recurringService: svc._id,
        period,
        status: "TODO",
        priority: svc.priority,
        owner: owner?._id ?? null,
        assignedBy: owner ? svc.createdBy : null,
        collaborators: svc.backupOwner && s(svc.backupOwner) !== s(owner?._id) ? [svc.backupOwner] : [],
        checklist: (svc.checklist ?? []).map((text: string) => ({ text })),
        startDate: startOf(sched.startDate),
        dueDate: endOf(sched.dueDate),
        approvalRequired: true,
        approvalMode: project.approvalMode ?? "DEPARTMENT",
        createdBy: svc.createdBy,
      });
    } catch (err: any) {
      if (err?.code === 11000 && err?.keyPattern?.recurringService) continue; // Another run created this month.
      throw err;
    }
    const n = periodIndex(svc.startPeriod, period);
    await log(task, svc.createdBy, "CREATED", `Generated month ${n} (${periodLabel(period)}) of "${svc.title}"`);
    if (owner) await log(task, svc.createdBy, "ASSIGNED", `Assigned to ${owner.name}`, null, owner.name);
    created.push({ id: String(task._id), period, owner: owner ? String(owner._id) : null });
  }

  // Only ever move forward ("yyyy-MM" strings compare in calendar order).
  await RecurringService.updateOne({ _id: svc._id }, { $max: { generatedThrough: due[due.length - 1] } });
  if (created.length) await refreshProjectProgress(project._id);
  return created;
}

/**
 * Months created ahead of time (before the lookahead became 0, or a service whose start was moved) are taken back
 * while nobody has touched them: no status change, no time, no comments, files, tickets, daily updates, subtasks
 * or dependants, and no activity beyond being created and assigned. They come back on their own when their month
 * starts. A future month someone already worked on is kept as it is. Returns how many were removed.
 */
export async function withdrawFutureMonths(svc: any, current: string): Promise<number> {
  if (!svc.generatedThrough || comparePeriods(svc.generatedThrough, current) <= 0) return 0;
  const future: any[] = await Task.find({
    recurringService: svc._id,
    period: { $gt: current },
    status: { $in: NOT_STARTED },
    submittedAt: null,
    completedAt: null,
    "timer.running": { $ne: true },
    "timer.totalSeconds": { $in: [0, null] },
    "timeLog.0": { $exists: false },
  }).select("_id period").lean();
  const ids = future.map((t) => t._id);
  const touched = new Set<string>();
  if (ids.length) {
    const [comments, files, tickets, updates, children, dependants, people, plans, dispatches] = await Promise.all([
      TaskComment.distinct("task", { task: { $in: ids } }),
      Attachment.distinct("entityId", { entityType: "Task", entityId: { $in: ids } }),
      Ticket.distinct("task", { task: { $in: ids } }),
      DailyUpdate.distinct("task", { task: { $in: ids } }),
      Task.distinct("parentTask", { parentTask: { $in: ids } }),
      Task.distinct("dependencies", { dependencies: { $in: ids } }),
      TaskActivity.distinct("task", { task: { $in: ids }, action: { $nin: ["CREATED", "ASSIGNED"] } }),
      ProjectDepartment.distinct("task", { task: { $in: ids } }),
      RequirementDispatch.distinct("task", { task: { $in: ids } }).catch(() => []),
    ]);
    for (const list of [comments, files, tickets, updates, children, dependants, people, plans, dispatches]) for (const id of list as unknown[]) if (id) touched.add(String(id));
  }
  const remove = ids.filter((id) => !touched.has(String(id)));
  if (remove.length) {
    await Task.deleteMany({ _id: { $in: remove }, status: { $in: NOT_STARTED } });
    await Promise.all([
      TaskActivity.deleteMany({ task: { $in: remove } }),
      // Links to a removed month would open "not found"; the month's own notice comes again when it opens.
      Notification.deleteMany({ entityType: "Task", entityId: { $in: remove } }),
      SeenItem.deleteMany({ kind: "task", entity: { $in: remove } }),
    ]);
  }
  // Generated up to: the current month, or the latest future month that was kept.
  const kept = await Task.find({ recurringService: svc._id, period: { $gt: current } }).sort({ period: -1 }).limit(1).select("period").lean();
  const through = (kept[0] as any)?.period ?? (comparePeriods(svc.startPeriod, current) > 0 ? null : current);
  await RecurringService.updateOne({ _id: svc._id }, { $set: { generatedThrough: through } });
  if (remove.length) {
    await refreshProjectProgress(svc.project);
    console.info(`[recurring] withdrew ${remove.length} future month(s) of service ${String(svc._id)}`);
  }
  return remove.length;
}

/** Brings one service up to date for this month: takes back early months, then opens any month that has arrived. */
async function bringUpToDate(svc: any, now: Date): Promise<void> {
  const current = periodOf(now);
  await withdrawFutureMonths(svc, current);
  if (svc.status !== "ACTIVE") return;
  const created = await generateMonths(svc._id, now);
  if (created.length) {
    const project: any = await Project.findById(svc.project).select("name manager").lean();
    if (project) await announceMonths(svc, project, created, null);
  }
}

/**
 * Called whenever projects are opened or listed, so a month never depends on a scheduler: the first person to
 * look at a project after the 1st (anyone who can see it, the Project Manager included) opens its new month.
 * Only services that are behind or ahead of the current month are touched, so an up-to-date project costs one
 * small query. Never throws: a page must load even if this fails (the next visit retries).
 */
export async function ensureProjectMonths(projectIds: (Types.ObjectId | string)[], now: Date = new Date()): Promise<void> {
  if (!projectIds.length) return;
  await ensureMonths({ project: { $in: projectIds.map((id) => oid(String(id))) } }, now);
}

/** Every service matching `scope` that is behind (a month has arrived) or ahead (months created early). */
async function ensureMonths(scope: Record<string, unknown>, now: Date): Promise<void> {
  try {
    const current = periodOf(now);
    const stale: any[] = await RecurringService.find({
      ...scope,
      status: { $in: ["ACTIVE", "PAUSED"] },
      $or: [
        { status: "ACTIVE", startPeriod: { $lte: current }, $or: [{ generatedThrough: null }, { generatedThrough: { $lt: current } }] },
        { generatedThrough: { $gt: current } },
      ],
    }).limit(1000).lean();
    for (const svc of stale) {
      try {
        await bringUpToDate(svc, now);
      } catch (err) {
        console.error("[recurring] couldn't bring service up to date", String(svc._id), err);
      }
    }
  } catch (err) {
    console.error("[recurring] month check failed", err);
  }
}

async function announceMonths(svc: any, project: any, created: { id: string; period: string; owner: string | null }[], actorId: string | null) {
  if (!created.length) return;
  const assigned = created.filter((c) => c.owner);
  const owner = assigned[0]?.owner ?? null;
  const link = created.length === 1 ? `/tasks/${created[0].id}` : `/projects/${project._id}?tab=recurring`;
  const months = created.length === 1 ? periodLabel(created[0].period) : `${created.length} months (${periodLabel(created[0].period)} – ${periodLabel(created[created.length - 1].period)})`;
  if (owner) {
    await notify({
      recipients: [owner],
      actorId,
      type: "TASK",
      actionable: true,
      title: created.length === 1 ? "New monthly task assigned to you" : "Monthly tasks assigned to you",
      message: `${svc.title} · ${months} (${project.name})`,
      link,
      entityType: created.length === 1 ? "Task" : "Project",
      entityId: created.length === 1 ? created[0].id : project._id,
    });
  }
  if (assigned.length < created.length) {
    const dept: any = await Department.findById(svc.department).select("head").lean();
    await notify({
      recipients: [project.manager, dept?.head],
      actorId,
      type: "TASK",
      title: "Monthly task needs an assignee",
      message: `${svc.title} · ${months} (${project.name})`,
      link,
      entityType: "Project",
      entityId: project._id,
    });
  }
}

let lastSweep = 0;
/**
 * Keeps every active service up to date: opens each month's task once the month starts, warns once when a
 * finite service is about to run out, and ends services whose months are all done or whose project
 * closed. There is no scheduler in this app, so like the task deadline sweep it runs opportunistically
 * (at most every 10 minutes) when tasks or services are listed. Every step is idempotent.
 */
export async function sweepRecurringServices(force = false): Promise<void> {
  if (!force && Date.now() - lastSweep < 10 * 60_000) return;
  lastSweep = Date.now();
  try {
    const now = new Date();
    const current = periodOf(now);
    // Months first: only services behind or ahead of this month are touched.
    await ensureMonths({}, now);
    const services: any[] = await RecurringService.find({ status: "ACTIVE", durationType: "FIXED" }).limit(1000).lean();
    for (const svc of services) {
      try {
        const last = lastPeriodOf(svc)!;
        // Ending soon: the last month is this month or next.
        if (!svc.endingSoonNotified && comparePeriods(last, addMonths(current, 1)) <= 0) {
          const claim = await RecurringService.updateOne({ _id: svc._id, endingSoonNotified: { $ne: true } }, { $set: { endingSoonNotified: true } });
          if (claim.modifiedCount) {
            const project: any = await Project.findById(svc.project).select("name manager").lean();
            await notify({
              recipients: [project?.manager, svc.owner],
              type: "PROJECT",
              title: "Recurring service ending soon",
              message: `${svc.title} ends after ${periodLabel(last)} (${project?.name ?? "project"}). Renew it if the client continues.`,
              link: `/projects/${svc.project}?tab=recurring`,
              entityType: "Project",
              entityId: svc.project,
            });
          }
        }
        // Finished: every month generated and none still open.
        const through = (await RecurringService.findById(svc._id).select("generatedThrough").lean() as any)?.generatedThrough;
        if (through === last && comparePeriods(current, last) >= 0) {
          const open = await Task.exists({ recurringService: svc._id, status: { $nin: ["COMPLETED", "CANCELLED"] } });
          if (!open) await endService(svc, null, "ENDED", "All months delivered");
        }
      } catch (err) {
        console.error("[recurring] sweep failed for", String(svc._id), err);
      }
    }
  } catch (err) {
    console.error("[recurring] sweep failed", err);
  }
}

/* ------------------------------------------------------------------ */
/* Ending, pausing, cancelling                                         */
/* ------------------------------------------------------------------ */

/**
 * Stops a service. Months already in progress or finished are kept as they are; months that have not
 * started and fall after the current month are cancelled (with an activity entry), so nothing new is
 * waiting on anyone. History is never deleted.
 */
async function endService(svc: any, actorId: string | null, status: Extract<RecurringStatus, "CANCELLED" | "ENDED">, reason: string): Promise<number> {
  const claim = await RecurringService.updateOne(
    { _id: svc._id, status: { $in: ["ACTIVE", "PAUSED"] } },
    { $set: { status, endedAt: new Date(), endedBy: actorId ? oid(actorId) : null, endReason: reason } }
  );
  if (!claim.modifiedCount) return 0;
  const future = await Task.find({ recurringService: svc._id, period: { $gt: periodOf(new Date()) }, ...notStarted }).select("_id project status").lean();
  for (const t of future) {
    await Task.updateOne({ _id: t._id }, { $set: { status: "CANCELLED" }, $pull: { tags: PAUSE_TAG } });
    await log(t, actorId ? oid(actorId) : svc.createdBy, "STATUS_CHANGED", `Cancelled: recurring service ${status === "CANCELLED" ? "cancelled" : "ended"}${reason ? ` (${reason})` : ""}`, t.status, "CANCELLED");
  }
  if (future.length) await refreshProjectProgress(svc.project);
  return future.length;
}

/** Called when a project is closed or cancelled: every recurring service on it stops for good. */
export async function endRecurringServicesForProject(projectId: Types.ObjectId | string, actorId: string, reason: string): Promise<void> {
  const services = await RecurringService.find({ project: projectId, status: { $in: ["ACTIVE", "PAUSED"] } }).lean();
  for (const svc of services) await endService(svc, actorId, "ENDED", reason);
}

/** Active recurring services on a project, for the closure check. */
export async function activeRecurringCount(projectId: Types.ObjectId | string): Promise<number> {
  return RecurringService.countDocuments({ project: projectId, status: { $in: ["ACTIVE", "PAUSED"] } });
}

/* ------------------------------------------------------------------ */
/* Access & mapping                                                    */
/* ------------------------------------------------------------------ */

async function loadProject(user: CurrentUser, projectId: string) {
  if (!hasPermission(user, "project:read")) throw forbidden();
  const ctx = await accessContext(user);
  const project: any = await Project.findById(projectId).select("name code status isArchived departments manager approvalMode").lean();
  if (!project || !canViewProject(ctx, project)) throw notFound("Project not found");
  return { ctx, project, manage: canManageProject(ctx, project._id) };
}

async function loadService(user: CurrentUser, id: string) {
  const svc: any = await RecurringService.findById(id);
  if (!svc) throw notFound("Recurring service not found");
  const { project, manage } = await loadProject(user, String(svc.project));
  return { svc, project, manage };
}

function assertManageable(project: any, manage: boolean) {
  if (!manage) throw forbidden("Only the project's manager can manage recurring services");
  if (project.isArchived) throw unprocessable("This project is archived. Unarchive it to make changes.");
  if (CLOSED_PROJECT.includes(project.status)) throw unprocessable("This project is closed; its recurring services can't change.");
}

const MONTH_FIELDS = "period status owner startDate dueDate submittedAt approvedAt completedAt taskNumber";

function toMonth(svc: any, t: any, now: Date): RecurringMonthDTO {
  return {
    period: t.period,
    label: periodLabel(t.period),
    index: periodIndex(svc.startPeriod, t.period),
    taskId: String(t._id),
    taskNumber: t.taskNumber,
    status: t.status as TaskStatus,
    state: monthState(t, now),
    owner: toUserRef(t.owner),
    startDate: iso(t.startDate),
    dueDate: iso(t.dueDate),
    submittedAt: iso(t.submittedAt),
    approvedAt: iso(t.approvedAt),
    completedAt: iso(t.completedAt),
  };
}

function toDTO(svc: any, project: any, months: any[], manage: boolean, now: Date): RecurringServiceDTO {
  return {
    id: String(svc._id),
    project: { id: String(project._id), name: project.name, code: project.code },
    title: svc.title,
    department: toDepartmentRef(svc.department),
    owner: toUserRef(svc.owner),
    backupOwner: toUserRef(svc.backupOwner),
    durationType: svc.durationType as RecurringDurationType,
    durationMonths: svc.durationMonths ?? null,
    startPeriod: svc.startPeriod,
    endPeriod: lastPeriodOf(svc),
    deliveryDay: svc.deliveryDay,
    priority: svc.priority as TaskPriority,
    status: svc.status as RecurringStatus,
    instructions: svc.instructions ?? "",
    checklist: svc.checklist ?? [],
    progress: recurringProgress(svc, months, periodOf(now), now),
    endedAt: iso(svc.endedAt),
    endReason: svc.endReason ?? "",
    createdAt: iso(svc.createdAt)!,
    can: { manage: manage && !project.isArchived && !CLOSED_PROJECT.includes(project.status) },
  };
}

const populateService = (q: any) => q.populate("department", DEPT_REF_FIELDS).populate("owner", USER_REF_FIELDS).populate("backupOwner", USER_REF_FIELDS);

/* ------------------------------------------------------------------ */
/* Queries                                                             */
/* ------------------------------------------------------------------ */

export async function listRecurringServices(user: CurrentUser, projectId: string, status = ""): Promise<RecurringServiceDTO[]> {
  const { project, manage } = await loadProject(user, projectId);
  await sweepRecurringServices();
  const filter: Record<string, unknown> = { project: project._id };
  if (status) filter.status = status;
  const services: any[] = await populateService(RecurringService.find(filter).sort({ status: 1, createdAt: 1 })).lean();
  const months: any[] = await Task.find({ recurringService: { $in: services.map((x) => x._id) } }).select(`recurringService ${MONTH_FIELDS}`).lean();
  const now = new Date();
  return services.map((svc) => toDTO(svc, project, months.filter((m) => s(m.recurringService) === String(svc._id)), manage, now));
}

export async function getRecurringService(user: CurrentUser, id: string): Promise<RecurringServiceDetailDTO> {
  const { svc, project, manage } = await loadService(user, id);
  const full: any = await populateService(RecurringService.findById(svc._id)).lean();
  const months: any[] = await Task.find({ recurringService: svc._id }).select(MONTH_FIELDS).populate("owner", USER_REF_FIELDS).sort({ period: 1 }).lean();
  const now = new Date();
  return { ...toDTO(full, project, months, manage, now), months: months.map((m) => toMonth(full, m, now)) };
}

/* ------------------------------------------------------------------ */
/* Mutations                                                           */
/* ------------------------------------------------------------------ */

export async function createRecurringService(user: CurrentUser, projectId: string, input: CreateInput): Promise<RecurringServiceDetailDTO> {
  const { project, manage } = await loadProject(user, projectId);
  assertManageable(project, manage);
  const id = await createRecurringServiceFor(user.id, project, input);
  return getRecurringService(user, id);
}

/**
 * Creates the service and its months. The caller has already checked that `actorId` may do this
 * (the project's manager, or whoever just created the project). Returns the new service id.
 */
export async function createRecurringServiceFor(actorId: string, project: any, input: CreateInput): Promise<string> {
  if (!["PLANNING", "ACTIVE", "ON_HOLD", "PM_ACCEPTED"].includes(project.status)) {
    throw unprocessable("Recurring services can be added once the Project Manager has accepted the project");
  }

  const dept: any = await Department.findById(input.department).select("name status").lean();
  if (!dept) throw unprocessable("Department not found", { department: "Department not found" });
  if (dept.status !== "ACTIVE") throw unprocessable(`${dept.name} is not active`, { department: "Department is not active" });
  if (input.projectService && !(await ProjectService.exists({ _id: oid(input.projectService), project: project._id }))) {
    throw unprocessable("That service isn't part of this project", { projectService: "Not part of this project" });
  }
  // Owner and backup follow the ordinary task owner rule (in the department; allocated to the project if needed).
  if (input.owner) await resolveOwner(project._id, input.owner, input.department, actorId);
  if (input.backupOwner) await resolveOwner(project._id, input.backupOwner, input.department, actorId);
  if (!project.departments.some((d: any) => String(d) === input.department)) {
    await Project.updateOne({ _id: project._id }, { $addToSet: { departments: oid(input.department) } });
  }

  const fixed = input.durationMonths != null;
  const svc = await RecurringService.create({
    project: project._id,
    projectService: input.projectService ? oid(input.projectService) : null,
    department: oid(input.department),
    title: input.title,
    instructions: input.instructions,
    checklist: input.checklist,
    frequency: "MONTHLY",
    durationType: fixed ? "FIXED" : "UNLIMITED",
    durationMonths: fixed ? input.durationMonths : null,
    startPeriod: input.startPeriod,
    firstStartDate: input.firstStartDate || null,
    firstDueDate: input.firstDueDate || null,
    deliveryDay: input.deliveryDay,
    priority: input.priority,
    owner: input.owner ? oid(input.owner) : null,
    backupOwner: input.backupOwner ? oid(input.backupOwner) : null,
    createdBy: oid(actorId),
  });

  const created = await generateMonths(svc._id);
  await announceMonths(svc, project, created, actorId);
  await recordAudit({
    actorId,
    action: "recurring.create",
    entityType: "Project",
    entityId: project._id,
    summary: `Added monthly service "${svc.title}" (${fixed ? `${input.durationMonths} month(s)` : "unlimited"} from ${periodLabel(input.startPeriod)}); ${created.length} month(s) generated`,
  });
  return String(svc._id);
}

/**
 * Edits apply to months that have not started yet. A new owner takes over those months (the change is
 * logged on each); months already being worked on or finished keep their owner and history.
 */
export async function updateRecurringService(user: CurrentUser, id: string, input: UpdateInput): Promise<RecurringServiceDetailDTO> {
  const { svc, project, manage } = await loadService(user, id);
  assertManageable(project, manage);
  if (["CANCELLED", "ENDED"].includes(svc.status)) throw unprocessable("This recurring service has ended");

  const set: Record<string, unknown> = {};
  for (const f of ["title", "instructions", "deliveryDay", "priority"] as const) {
    if (input[f] !== undefined && input[f] !== svc[f]) set[f] = input[f];
  }
  let newOwner: any = undefined;
  if (input.owner !== undefined && (input.owner || null) !== (svc.owner ? String(svc.owner) : null)) {
    newOwner = input.owner ? await resolveOwner(project._id, input.owner, String(svc.department), user.id) : null;
    set.owner = newOwner?._id ?? null;
  }
  if (input.backupOwner !== undefined && (input.backupOwner || null) !== (svc.backupOwner ? String(svc.backupOwner) : null)) {
    if (input.backupOwner) await resolveOwner(project._id, input.backupOwner, String(svc.department), user.id);
    set.backupOwner = input.backupOwner ? oid(input.backupOwner) : null;
  }
  if (!Object.keys(set).length) return getRecurringService(user, id);

  await RecurringService.updateOne({ _id: svc._id }, { $set: set });
  const current = periodOf(new Date());
  const pending: any[] = await Task.find({ recurringService: svc._id, period: { $gte: current }, ...notStarted }).select("_id project period owner collaborators").lean();
  const title = (set.title as string | undefined) ?? svc.title;
  for (const t of pending) {
    const tset: Record<string, unknown> = {};
    if (set.title !== undefined) tset.title = instanceTitle(title, t.period);
    if (set.instructions !== undefined) tset.description = set.instructions;
    if (set.priority !== undefined) tset.priority = set.priority;
    // Due dates move only for later months; the current month's deadline was already communicated.
    if (set.deliveryDay !== undefined && t.period > current) {
      tset.dueDate = endOf(scheduleFor(t.period, { ...svc.toObject(), deliveryDay: set.deliveryDay as number }).dueDate);
    }
    if (newOwner !== undefined) {
      tset.owner = newOwner?._id ?? null;
      tset.assignedBy = newOwner ? oid(user.id) : null;
    }
    if (set.backupOwner !== undefined) {
      const owner = s(tset.owner ?? t.owner);
      const others = (t.collaborators ?? []).filter((c: any) => s(c) !== s(svc.backupOwner));
      tset.collaborators = set.backupOwner && s(set.backupOwner) !== owner ? [...others, set.backupOwner] : others;
    }
    if (!Object.keys(tset).length) continue;
    await Task.updateOne({ _id: t._id }, { $set: tset });
    if (newOwner !== undefined) {
      await log(t, oid(user.id), "ASSIGNED", newOwner ? `Reassigned to ${newOwner.name} (recurring service owner changed)` : "Unassigned (recurring service owner removed)", null, newOwner?.name ?? null);
    } else {
      await log(t, oid(user.id), "UPDATED", "Updated from its recurring service settings");
    }
  }
  if (newOwner) {
    await notify({
      recipients: [newOwner._id],
      actorId: user.id,
      type: "TASK",
      actionable: true,
      title: "Monthly service assigned to you",
      message: `${title} (${project.name}) · ${pending.length} upcoming month(s)`,
      link: `/projects/${project._id}?tab=recurring`,
      entityType: "Project",
      entityId: project._id,
    });
  }
  await recordAudit({
    actorId: user.id,
    action: "recurring.update",
    entityType: "Project",
    entityId: project._id,
    summary: `Updated monthly service "${title}": ${Object.keys(set).join(", ")} (${pending.length} upcoming month(s) updated)`,
  });
  return getRecurringService(user, id);
}

export async function recurringServiceAction(user: CurrentUser, id: string, input: ActionInput): Promise<RecurringServiceDetailDTO> {
  const { svc, project, manage } = await loadService(user, id);
  assertManageable(project, manage);
  const current = periodOf(new Date());
  const actor = oid(user.id);

  if (input.action === "pause") {
    if (svc.status !== "ACTIVE") throw unprocessable("Only an active service can be paused");
    await RecurringService.updateOne({ _id: svc._id, status: "ACTIVE" }, { $set: { status: "PAUSED", pausedAt: new Date() } });
    const held = await Task.find({ recurringService: svc._id, period: { $gt: current }, ...notStarted, status: { $in: ["BACKLOG", "TODO"] } }).select("_id project status").lean();
    for (const t of held) {
      await Task.updateOne({ _id: t._id }, { $set: { status: "ON_HOLD" }, $addToSet: { tags: PAUSE_TAG } });
      await log(t, actor, "STATUS_CHANGED", "On hold: recurring service paused", t.status, "ON_HOLD");
    }
  } else if (input.action === "resume") {
    if (svc.status !== "PAUSED") throw unprocessable("Only a paused service can be resumed");
    // Months skipped while paused are not back-filled: generation continues from the current month.
    const skipTo = addMonths(current, -1);
    const set: Record<string, unknown> = { status: "ACTIVE", pausedAt: null };
    await RecurringService.updateOne({ _id: svc._id, status: "PAUSED" }, { $set: set, ...(svc.durationType === "UNLIMITED" ? { $max: { generatedThrough: skipTo } } : {}) });
    const held = await Task.find({ recurringService: svc._id, tags: PAUSE_TAG, status: "ON_HOLD" }).select("_id project").lean();
    for (const t of held) {
      await Task.updateOne({ _id: t._id }, { $set: { status: "TODO" }, $pull: { tags: PAUSE_TAG } });
      await log(t, actor, "STATUS_CHANGED", "Released: recurring service resumed", "ON_HOLD", "TODO");
    }
    const created = await generateMonths(svc._id);
    await announceMonths(svc, project, created, user.id);
  } else {
    if (!["ACTIVE", "PAUSED"].includes(svc.status)) throw unprocessable("This recurring service has already ended");
    if (input.reason.length < 3) throw unprocessable("Give a reason for cancelling", { reason: "A reason is required" });
    const cancelled = await endService(svc, user.id, "CANCELLED", input.reason);
    await notify({
      recipients: [svc.owner, svc.backupOwner],
      actorId: user.id,
      type: "PROJECT",
      title: "Recurring service cancelled",
      message: `${svc.title} (${project.name})${cancelled ? ` · ${cancelled} upcoming month(s) cancelled` : ""}`,
      link: `/projects/${project._id}?tab=recurring`,
      entityType: "Project",
      entityId: project._id,
    });
  }

  await recordAudit({
    actorId: user.id,
    action: `recurring.${input.action}`,
    entityType: "Project",
    entityId: project._id,
    summary: `${input.action === "pause" ? "Paused" : input.action === "resume" ? "Resumed" : "Cancelled"} monthly service "${svc.title}"${input.reason ? `: ${input.reason}` : ""}`,
  });
  return getRecurringService(user, id);
}
