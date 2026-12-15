import "server-only";
import type { z } from "zod";
import type { CurrentUser } from "@/lib/auth/current-user";
import { forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { OPEN_CONTENT_STATUSES, reminderKind, shiftDay, type ContentPlatform, type ContentStatus } from "@/lib/content-calendar";
import type { TaskStatus, TicketStatus } from "@/lib/constants";
import { notify } from "@/lib/notify";
import { formatDay } from "@/lib/dates";
import { hasPermission } from "@/lib/permissions";
import type { createContentSchema, updateContentSchema } from "@/lib/validations/content-calendar";
import { ContentItem, Notification, Project, ProjectMember, Task, Ticket, User } from "@/models";
import type { ContentItemDTO, MyPostDTO, ProjectCalendarDTO, ReminderDTO } from "@/types/content-calendar";
import type { NotificationDTO } from "@/types/dto";
import { accessContext, canManageProject, canViewProject, projectVisibilityFilter, taskVisibilityFilter } from "./access";
import { toNotificationDTO } from "./dashboard.service";
import { toUserRef, USER_REF_FIELDS } from "./mappers";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Project content calendar. Anyone who can see a project can see its calendar. People working on it (not
 * observers) can plan posts; a post can be changed by whoever created it, anyone mentioned on it, or the
 * project's manager; only its creator or the manager can delete it.
 */
async function openProject(user: CurrentUser, projectId: string) {
  if (!hasPermission(user, "project:read")) throw forbidden();
  const [ctx, project] = await Promise.all([accessContext(user), Project.findById(projectId).select("name manager departments status isArchived").lean<any>()]);
  if (!project || !canViewProject(ctx, project)) throw notFound("Project not found");
  const manage = canManageProject(ctx, project._id);
  const writable = !project.isArchived && project.status !== "CANCELLED";
  const member = await ProjectMember.exists({ project: project._id, user: oid(user.id), isActive: true, projectRole: { $ne: "OBSERVER" } });
  const leads = (project.departments ?? []).some((d: any) => ctx.headed.has(String(d)) || ctx.led.has(String(d)));
  return { ctx, project, manage, writable, create: writable && (manage || !!member || leads) };
}
type Open = Awaited<ReturnType<typeof openProject>>;

/** People who can be mentioned: the project's active team, its manager, and yourself. */
async function mentionable(user: CurrentUser, project: any) {
  const members = await ProjectMember.find({ project: project._id, isActive: true }).distinct("user");
  const ids = [...members, ...(project.manager ? [project.manager] : []), oid(user.id)];
  return User.find({ _id: { $in: ids }, status: "ACTIVE" }).select("name email employeeId").sort({ name: 1 }).lean<any[]>();
}

function toDTO(i: any, user: CurrentUser, access: Pick<Open, "manage" | "writable">): ContentItemDTO {
  const creator = String(i.createdBy?._id ?? i.createdBy) === user.id;
  const mentioned = (i.people ?? []).some((p: any) => String(p?._id ?? p) === user.id);
  return {
    id: String(i._id),
    title: i.title,
    notes: i.notes ?? "",
    platforms: (i.platforms ?? []) as ContentPlatform[],
    date: i.date,
    time: i.time ?? "",
    people: (i.people ?? []).map(toUserRef).filter(Boolean),
    remindDaysBefore: i.remindDaysBefore ?? 1,
    status: i.status as ContentStatus,
    important: !!i.important,
    createdBy: toUserRef(i.createdBy),
    ticket: i.ticket?.ticketNumber ? { id: String(i.ticket._id), ticketNumber: i.ticket.ticketNumber, status: i.ticket.status as TicketStatus, assignee: toUserRef(i.ticket.assignee) } : null,
    can: { edit: access.writable && (access.manage || creator || mentioned), delete: access.writable && (access.manage || creator) },
  };
}

const populated = (filter: Record<string, unknown>) =>
  ContentItem.find(filter).sort({ date: 1, time: 1 }).populate("people", USER_REF_FIELDS).populate("createdBy", USER_REF_FIELDS)
    .populate({ path: "ticket", select: "ticketNumber status assignee task taskAutoCreated", populate: { path: "assignee", select: USER_REF_FIELDS } });

export async function projectCalendar(user: CurrentUser, projectId: string, month: string, today: string): Promise<ProjectCalendarDTO> {
  const access = await openProject(user, projectId);
  const { ctx, project } = access;
  // The month grid also shows a few days of the months either side.
  const from = shiftDay(`${month}-01`, -7);
  const to = shiftDay(`${month}-01`, 45);
  const [items, missed, tasks, people] = await Promise.all([
    populated({ project: project._id, date: { $gte: from, $lte: to } }).limit(500).lean(),
    populated({ project: project._id, date: { $lt: today }, status: { $in: OPEN_CONTENT_STATUSES } }).limit(50).lean(),
    Task.find({ $and: [taskVisibilityFilter(ctx), { project: project._id, status: { $ne: "CANCELLED" }, dueDate: { $gte: new Date(`${from}T00:00:00.000Z`), $lte: new Date(`${to}T23:59:59.999Z`) } }] })
      .select("taskNumber title status dueDate owner").populate("owner", USER_REF_FIELDS).limit(500).lean<any[]>(),
    mentionable(user, project),
  ]);
  // A post's ticket creates a task of its own; showing that too would list the same work twice.
  const ofPosts = new Set((items as any[]).filter((i) => i.ticket?.taskAutoCreated).map((i) => String(i.ticket.task)));
  return {
    items: items.map((i) => toDTO(i, user, access)),
    missed: missed.map((i) => toDTO(i, user, access)),
    tasks: tasks.filter((t) => !ofPosts.has(String(t._id))).map((t) => ({ id: String(t._id), taskNumber: t.taskNumber, title: t.title, status: t.status as TaskStatus, date: t.dueDate.toISOString().slice(0, 10), owner: toUserRef(t.owner) })),
    people: people.map((p) => ({ id: String(p._id), name: p.name, email: p.email, employeeId: p.employeeId })),
    can: { create: access.create },
  };
}

/** Everyone newly mentioned must be someone who can be mentioned; people already on the post may stay. */
async function checkPeople(user: CurrentUser, project: any, people: string[], already: string[] = []) {
  const allowed = new Set([...(await mentionable(user, project)).map((p) => String(p._id)), ...already]);
  if (people.some((p) => !allowed.has(p))) throw unprocessable("You can only mention people working on this project", { people: "Not on this project" });
  return [...new Set(people)];
}

const link = (projectId: unknown) => `/projects/${projectId}?tab=calendar`;

type Post = { _id: unknown; title: string; date: string; time?: string | null; notes?: string | null; important?: boolean | null };

/** "Thursday, 24 December at 5:30 PM" */
function when(date: string, time?: string | null) {
  const on = formatDay(date, "EEEE, d MMMM");
  if (!time) return on;
  const [h, m] = time.split(":").map(Number);
  return `${on} at ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const quote = (note: string) => `Note: ${note.length > 300 ? `${note.slice(0, 300)}…` : note}`;

/** A message from a person about a post: shown when the recipient next opens the app, and kept in the bell. */
async function tell(user: CurrentUser, project: any, item: Post, recipients: string[], headline: string, lines: string[]) {
  await notify({
    recipients,
    actorId: user.id,
    type: "PROJECT",
    title: `${user.name} ${headline}`,
    message: [`"${item.title}" · ${project.name}`, ...lines].join("\n"),
    link: link(project._id),
    entityType: "ContentItem",
    entityId: String(item._id),
  });
}

const tellMentioned = (user: CurrentUser, project: any, item: Post, recipients: string[]) =>
  tell(user, project, item, recipients, item.important ? "mentioned you on an important post" : "mentioned you on a post", [`Post it on ${when(item.date, item.time)}`, ...(item.notes ? [quote(item.notes)] : [])]);

/** What changed that the people on a post need to know, as one message. Nothing for cosmetic edits. */
function describeChange(before: Post & { status: string }, after: Post & { status: string }) {
  const found: { headline: string; line: string }[] = [];
  if (before.status !== after.status && after.status === "CANCELLED") found.push({ headline: "cancelled your post", line: "It no longer needs to be posted." });
  if (!before.important && after.important) found.push({ headline: "marked your post important", line: `Please post it on ${when(after.date, after.time)}` });
  if (before.date !== after.date || (before.time ?? "") !== (after.time ?? "")) found.push({ headline: "moved your post", line: `New time: ${when(after.date, after.time)} (was ${when(before.date, before.time)})` });
  if ((before.notes ?? "") !== (after.notes ?? "") && after.notes) found.push({ headline: "left a note on your post", line: quote(after.notes) });
  if (before.status !== after.status && after.status === "READY") found.push({ headline: "marked your post ready", line: `Ready to post on ${when(after.date, after.time)}` });
  if (before.status !== after.status && after.status === "POSTED") found.push({ headline: "published your post", line: "Marked as posted." });
  return found.length ? { headline: found[0].headline, lines: found.map((f) => f.line) } : null;
}

export async function createContent(user: CurrentUser, projectId: string, input: z.output<typeof createContentSchema>): Promise<{ id: string }> {
  const { project, create } = await openProject(user, projectId);
  if (!create) throw forbidden("You can't add posts to this project");
  const people = await checkPeople(user, project, input.people);
  const item = await ContentItem.create({
    ...input,
    people,
    project: project._id,
    createdBy: user.id,
    remindOn: shiftDay(input.date, -input.remindDaysBefore),
    postedAt: input.status === "POSTED" ? new Date() : null,
  });
  await tellMentioned(user, project, item, people);
  await recordAudit({ actorId: user.id, action: "content.create", entityType: "Project", entityId: project._id, summary: `Planned post "${item.title}" for ${item.date}` });
  return { id: String(item._id) };
}

/**
 * Puts the caller's ticket on the calendar, on its due date. A post with the same name already on that day (and
 * without a ticket) takes the ticket, so the day doesn't list the same thing twice.
 */
export async function addTicketToCalendar(user: CurrentUser, projectId: string, ticketId: string): Promise<{ id: string; date: string; merged: boolean }> {
  const access = await openProject(user, projectId);
  const ticket = await Ticket.findOne({ _id: ticketId, project: access.project._id, createdBy: oid(user.id) }).select("title description dueDate").lean<any>();
  if (!ticket) throw notFound("Ticket not found");
  if (!ticket.dueDate) throw unprocessable("Give the ticket a due date to put it on the calendar", { dueDate: "Pick a date" });
  const date: string = ticket.dueDate.toISOString().slice(0, 10);
  const already = await ContentItem.findOne({ project: access.project._id, ticket: ticket._id }).select("date").lean<any>();
  if (already) return { id: String(already._id), date: already.date, merged: true };

  const title: string = ticket.title.slice(0, 150);
  const sameDay = await ContentItem.find({ project: access.project._id, date, ticket: null, status: { $in: OPEN_CONTENT_STATUSES } });
  const match = sameDay.find((i) => i.title.trim().toLowerCase() === title.trim().toLowerCase() && toDTO(i.toObject(), user, access).can.edit);
  if (match) {
    await ContentItem.updateOne({ _id: match._id }, { $set: { ticket: ticket._id } });
    return { id: String(match._id), date, merged: true };
  }
  if (!access.create) throw forbidden("You can't add to this project's calendar");
  const item = await ContentItem.create({ project: access.project._id, title, notes: (ticket.description ?? "").slice(0, 2000), date, people: [user.id], createdBy: user.id, remindOn: shiftDay(date, -1), ticket: ticket._id });
  await recordAudit({ actorId: user.id, action: "content.create", entityType: "Project", entityId: access.project._id, summary: `Added ticket "${title}" to the calendar on ${date}` });
  return { id: String(item._id), date, merged: false };
}

async function openItem(user: CurrentUser, projectId: string, itemId: string) {
  const access = await openProject(user, projectId);
  const item = await ContentItem.findOne({ _id: itemId, project: access.project._id });
  if (!item) throw notFound("Post not found");
  return { access, item, can: toDTO(item.toObject(), user, access).can };
}

export async function updateContent(user: CurrentUser, projectId: string, itemId: string, input: z.output<typeof updateContentSchema>): Promise<void> {
  const { access, item, can } = await openItem(user, projectId, itemId);
  if (!can.edit) throw forbidden("Only the creator, the people mentioned or the project manager can change this post");
  const before = (item.people ?? []).map(String);
  const old = { _id: item._id, title: item.title, date: item.date, time: item.time, notes: item.notes, important: item.important, status: String(item.status) };
  const people = input.people ? await checkPeople(user, access.project, input.people, before) : undefined;
  // Only your own ticket, raised for this project, can be attached.
  if (input.ticket && !(await Ticket.exists({ _id: input.ticket, project: access.project._id, createdBy: oid(user.id) }))) {
    throw unprocessable("That ticket can't be linked to this post", { ticket: "Raise the ticket for this project" });
  }
  item.set({ ...input, ...(people ? { people } : {}) });
  item.remindOn = shiftDay(item.date, -(item.remindDaysBefore ?? 1));
  if (input.status) item.postedAt = input.status === "POSTED" ? (item.postedAt ?? new Date()) : null;
  await item.save();
  const now = (item.people ?? []).map(String);
  await tellMentioned(user, access.project, item, now.filter((p) => !before.includes(p)));
  const change = describeChange(old, { _id: item._id, title: item.title, date: item.date, time: item.time, notes: item.notes, important: item.important, status: String(item.status) });
  if (change) await tell(user, access.project, item, now.filter((p) => before.includes(p)), change.headline, change.lines);
  await recordAudit({ actorId: user.id, action: "content.update", entityType: "Project", entityId: access.project._id, summary: `Updated post "${item.title}" (${item.date})` });
}

export async function deleteContent(user: CurrentUser, projectId: string, itemId: string): Promise<void> {
  const { access, item, can } = await openItem(user, projectId, itemId);
  if (!can.delete) throw forbidden("Only the creator or the project manager can delete this post");
  await item.deleteOne();
  await tell(user, access.project, item, (item.people ?? []).map(String), "deleted your post", [`It was planned for ${when(item.date, item.time)}`]);
  await recordAudit({ actorId: user.id, action: "content.delete", entityType: "Project", entityId: access.project._id, summary: `Deleted post "${item.title}" (${item.date})` });
}

/**
 * The caller's reminders for `today`: posts they're mentioned on that are coming up, due today, or missed.
 * Worked out when the app is opened, so it needs no scheduled job. The first time each stage of a reminder is
 * seen it is also added to the notification bell.
 */
export async function myReminders(user: CurrentUser, today: string): Promise<ReminderDTO[]> {
  if (!hasPermission(user, "project:read")) return [];
  const me = oid(user.id);
  const items = await ContentItem.find({ people: me, status: { $in: OPEN_CONTENT_STATUSES }, remindOn: { $lte: today } })
    .sort({ date: 1, time: 1 }).limit(50).populate("people", USER_REF_FIELDS).lean<any[]>();
  if (!items.length) return [];
  // Only projects the person can still see, and that are still running.
  const ctx = await accessContext(user);
  const projects = await Project.find({ $and: [projectVisibilityFilter(ctx), { _id: { $in: items.map((i) => i.project) }, isArchived: { $ne: true }, status: { $ne: "CANCELLED" } }] }).select("name").lean<any[]>();
  const names = new Map(projects.map((p) => [String(p._id), p.name as string]));
  const visible = items.filter((i) => names.has(String(i.project)));

  await Promise.all(visible.map(async (i) => {
    const kind = reminderKind(i.date, today);
    const key = `${user.id}:${kind}:${i.date}`;
    if (i.remindersSent?.includes(key)) return;
    // Claim it in one atomic write, so two open tabs can't both notify.
    const claimed = await ContentItem.updateOne({ _id: i._id, remindersSent: { $ne: key } }, { $push: { remindersSent: key } }, { timestamps: false });
    if (!claimed.modifiedCount) return;
    await notify({
      recipients: [user.id],
      type: "PROJECT",
      title: (i.important ? "Important: " : "") + (kind === "TODAY" ? `Post today: ${i.title}` : kind === "OVERDUE" ? `Missed post: ${i.title}` : `Coming up: ${i.title}`),
      message: `${names.get(String(i.project))} · planned for ${when(i.date, i.time)}`,
      link: link(i.project),
      entityType: "ContentItem",
      entityId: String(i._id),
      actionable: true,
    });
  }));

  return visible.map((i) => ({
    id: String(i._id),
    important: !!i.important,
    title: i.title,
    date: i.date,
    time: i.time ?? "",
    kind: reminderKind(i.date, today),
    platforms: i.platforms ?? [],
    people: (i.people ?? []).map(toUserRef).filter(Boolean) as ReminderDTO["people"],
    project: { id: String(i.project), name: names.get(String(i.project))! },
  }));
}

/** Unread messages other people caused. Reminders have no sender, so they aren't repeated here. */
export async function myCalendarMessages(user: CurrentUser): Promise<NotificationDTO[]> {
  const rows = await Notification.find({ recipient: oid(user.id), isRead: false, entityType: "ContentItem", actor: { $ne: null } })
    .sort({ createdAt: -1 }).limit(50).populate("actor", USER_REF_FIELDS).lean();
  return rows.map(toNotificationDTO);
}

/** Every open post the caller is mentioned on, in projects they can still see, soonest first. */
export async function myPosts(user: CurrentUser, today: string): Promise<MyPostDTO[]> {
  if (!hasPermission(user, "project:read")) return [];
  const items = await ContentItem.find({ people: oid(user.id), status: { $in: OPEN_CONTENT_STATUSES } })
    .sort({ date: 1, time: 1 }).limit(200).populate("people", USER_REF_FIELDS).populate("createdBy", USER_REF_FIELDS).lean<any[]>();
  if (!items.length) return [];
  const ctx = await accessContext(user);
  const projects = await Project.find({ $and: [projectVisibilityFilter(ctx), { _id: { $in: items.map((i) => i.project) }, isArchived: { $ne: true }, status: { $ne: "CANCELLED" } }] }).select("name").lean<any[]>();
  const names = new Map(projects.map((p) => [String(p._id), p.name as string]));
  return items.filter((i) => names.has(String(i.project))).map((i) => ({
    id: String(i._id),
    important: !!i.important,
    title: i.title,
    notes: i.notes ?? "",
    date: i.date,
    time: i.time ?? "",
    kind: reminderKind(i.date, today),
    platforms: i.platforms ?? [],
    people: (i.people ?? []).map(toUserRef).filter(Boolean) as MyPostDTO["people"],
    createdBy: toUserRef(i.createdBy),
    project: { id: String(i.project), name: names.get(String(i.project))! },
  }));
}
