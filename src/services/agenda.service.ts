import "server-only";
import type { CurrentUser } from "@/lib/auth/current-user";
import { OPEN_CONTENT_STATUSES } from "@/lib/content-calendar";
import type { ProjectStatus } from "@/lib/constants";
import { OPEN_TASK_STATUSES, TICKET_OPEN_STATUSES } from "@/lib/constants";
import { hasModule } from "@/lib/modules";
import { hasPermission } from "@/lib/permissions";
import { ContentItem, Project, Task, Ticket } from "@/models";
import type { AgendaItemDTO, MyWorkDTO, WorkItemDTO } from "@/types/agenda";
import { accessContext, projectVisibilityFilter } from "./access";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any -- lean() documents, as in the other services */

const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** Closed (or dropped) projects leave the calendars: their work is over. */
const CLOSED_PROJECT_STATUSES: ProjectStatus[] = ["COMPLETED", "CANCELLED"];
const isClosed = (project: any) => !!project && CLOSED_PROJECT_STATUSES.includes(project.status);
/** Due dates are stored as UTC midnight of the day; the range is inclusive. */
const dayRange = (from: string, to: string) => ({ $gte: new Date(`${from}T00:00:00.000Z`), $lte: new Date(`${to}T23:59:59.999Z`) });

/**
 * The person's own open work between two days: calendar posts they are tagged on or whose ticket they are
 * working on, tasks they own or collaborate on, and tickets assigned to them. Each kind only when the user may open it.
 */
export async function myAgenda(user: CurrentUser, from: string, to: string): Promise<AgendaItemDTO[]> {
  const self = oid(user.id);
  const seePosts = hasPermission(user, "project:read") && hasModule(user.modules, "projects");
  const seeTasks = hasPermission(user, "task:read") && hasModule(user.modules, "my-tasks", "all-tasks");
  const seeTickets = hasModule(user.modules, "tickets", "my-tasks");

  const myOpenTickets = seePosts || seeTickets
    ? await Ticket.find({ assignee: self, status: { $in: TICKET_OPEN_STATUSES } }).select("ticketNumber title dueDate status priority project").populate("project", "name status").lean<any[]>()
    : [];

  const [posts, tasks] = await Promise.all([
    seePosts
      ? ContentItem.find({ date: { $gte: from, $lte: to }, status: { $in: OPEN_CONTENT_STATUSES }, $or: [{ people: self }, { ticket: { $in: myOpenTickets.map((t) => t._id) } }] })
          .select("title date time status important project ticket").sort({ date: 1, time: 1 }).limit(300).lean<any[]>()
      : [],
    seeTasks
      ? Task.find({ dueDate: dayRange(from, to), status: { $in: OPEN_TASK_STATUSES }, $or: [{ owner: self }, { collaborators: self }] })
          .select("taskNumber title dueDate status priority project").populate("project", "name status").sort({ dueDate: 1 }).limit(300).lean<any[]>()
      : [],
  ]);

  // Posts only from projects the user can still open (not archived or cancelled).
  let projectNames = new Map<string, string>();
  if (posts.length) {
    const ctx = await accessContext(user);
    const visible = await Project.find({ $and: [projectVisibilityFilter(ctx), { _id: { $in: posts.map((p) => p.project) }, isArchived: { $ne: true }, status: { $nin: CLOSED_PROJECT_STATUSES } }] }).select("name").lean<any[]>();
    projectNames = new Map(visible.map((p) => [String(p._id), p.name as string]));
  }
  const projectOf = (p: any) => (p?._id ? { id: String(p._id), name: p.name as string } : null);
  const urgent = (priority: unknown) => priority === "URGENT" || priority === "HIGH";

  const shownPosts = posts.filter((p) => projectNames.has(String(p.project)));
  // A post and its own ticket due the same day are one piece of work: list the post, with the ticket's number.
  const ticketNumber = new Map(myOpenTickets.map((t) => [String(t._id), t.ticketNumber as string]));
  const merged = new Set(shownPosts.filter((p) => p.ticket && myOpenTickets.some((t) => String(t._id) === String(p.ticket) && t.dueDate && ymd(t.dueDate) === p.date)).map((p) => String(p.ticket)));

  const items: AgendaItemDTO[] = [
    ...shownPosts.map((p): AgendaItemDTO => ({
      id: String(p._id), kind: "post", title: p.title, date: p.date, time: p.time ?? "", number: (p.ticket && ticketNumber.get(String(p.ticket))) || "", status: p.status, important: !!p.important,
      href: `/projects/${p.project}?tab=calendar`, project: { id: String(p.project), name: projectNames.get(String(p.project))! },
    })),
    ...tasks.filter((t) => !isClosed(t.project)).map((t): AgendaItemDTO => ({
      id: String(t._id), kind: "task", title: t.title, date: ymd(t.dueDate), time: "", number: t.taskNumber ?? "", status: t.status, important: urgent(t.priority),
      href: `/tasks/${t._id}`, project: projectOf(t.project),
    })),
    ...(seeTickets ? myOpenTickets : []).filter((t) => !merged.has(String(t._id)) && !isClosed(t.project) && t.dueDate && ymd(t.dueDate) >= from && ymd(t.dueDate) <= to).map((t): AgendaItemDTO => ({
      id: String(t._id), kind: "ticket", title: t.title, date: ymd(t.dueDate), time: "", number: t.ticketNumber ?? "", status: t.status, important: urgent(t.priority),
      href: `/tickets/${t._id}`, project: projectOf(t.project),
    })),
  ];
  return items.sort((a, b) => a.date.localeCompare(b.date) || (a.time || "99").localeCompare(b.time || "99") || Number(b.important) - Number(a.important));
}

/**
 * Everything on the person's plate for their own profile: tasks they own or collaborate on and tickets assigned to
 * them, split into pending and done. Cancelled work is left out; done work is the most recent 50.
 */
export async function myWork(user: CurrentUser, today: string): Promise<MyWorkDTO> {
  const self = oid(user.id);
  const seeTasks = hasPermission(user, "task:read") && hasModule(user.modules, "my-tasks", "all-tasks");
  const seeTickets = hasModule(user.modules, "tickets", "my-tasks");
  const fields = "title status priority dueDate completedAt project owner";
  const [openTasks, doneTasks, openTickets, doneTickets] = await Promise.all([
    seeTasks ? Task.find({ status: { $in: OPEN_TASK_STATUSES }, $or: [{ owner: self }, { collaborators: self }] }).select(`taskNumber ${fields}`).populate("project", "name status").limit(300).lean<any[]>() : [],
    seeTasks ? Task.find({ status: "COMPLETED", $or: [{ owner: self }, { collaborators: self }] }).select(`taskNumber ${fields}`).populate("project", "name status").sort({ completedAt: -1, updatedAt: -1 }).limit(50).lean<any[]>() : [],
    seeTickets ? Ticket.find({ assignee: self, status: { $in: TICKET_OPEN_STATUSES } }).select(`ticketNumber ${fields}`).populate("project", "name status").limit(300).lean<any[]>() : [],
    seeTickets ? Ticket.find({ assignee: self, status: "COMPLETED" }).select(`ticketNumber ${fields}`).populate("project", "name status").sort({ completedAt: -1, updatedAt: -1 }).limit(50).lean<any[]>() : [],
  ]);
  const [taskDone, ticketDone] = await Promise.all([
    seeTasks ? Task.countDocuments({ status: "COMPLETED", $or: [{ owner: self }, { collaborators: self }] }) : 0,
    seeTickets ? Ticket.countDocuments({ assignee: self, status: "COMPLETED" }) : 0,
  ]);

  const toItem = (kind: "task" | "ticket") => (d: any): WorkItemDTO => ({
    id: String(d._id),
    kind,
    number: (kind === "task" ? d.taskNumber : d.ticketNumber) ?? "",
    title: d.title,
    status: d.status,
    priority: d.priority ?? "MEDIUM",
    dueDate: d.dueDate ? ymd(d.dueDate) : null,
    completedAt: d.completedAt ? new Date(d.completedAt).toISOString() : null,
    role: kind === "ticket" ? "Assignee" : String(d.owner) === user.id ? "Owner" : "Collaborator",
    href: kind === "task" ? `/tasks/${d._id}` : `/tickets/${d._id}`,
    project: d.project?._id ? { id: String(d.project._id), name: d.project.name, closed: isClosed(d.project) } : null,
  });
  const overdue = (i: WorkItemDTO) => !!i.dueDate && i.dueDate < today;

  const pendingTasks = openTasks.map(toItem("task"));
  const pendingTickets = openTickets.map(toItem("ticket"));
  const pending = [...pendingTasks, ...pendingTickets].sort((a, b) =>
    Number(overdue(b)) - Number(overdue(a)) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.title.localeCompare(b.title));
  const done = [...doneTasks.map(toItem("task")), ...doneTickets.map(toItem("ticket"))]
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")).slice(0, 50);

  return {
    summary: {
      tasks: { pending: pendingTasks.length, done: taskDone, overdue: pendingTasks.filter(overdue).length },
      tickets: { pending: pendingTickets.length, done: ticketDone, overdue: pendingTickets.filter(overdue).length },
    },
    pending,
    done,
  };
}
