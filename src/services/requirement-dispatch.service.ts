import "server-only";
import { REQUIREMENT_DISPATCH_ENABLED } from "@/lib/features";
import type { ClientSession } from "mongoose";
import { Types } from "mongoose";
import type { CurrentUser } from "@/lib/auth/current-user";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { withTransaction } from "@/lib/transaction";
import { serviceLabel } from "@/lib/constants";
import type { DispatchRequirementInput } from "@/lib/validations/requirement-dispatch";
import { ClientDepartment, ClientServiceRequirement, Department, RequirementDispatch, Task, TaskActivity, User } from "@/models";
import type { RequirementDispatchDTO } from "@/types/dto";
import { loadVisible, requireFull } from "./client-core";
import { iso, toUserRef, USER_REF_FIELDS } from "./mappers";
import { oid } from "./scope";
import { generateTaskNumber } from "./task.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

const mayDispatch = (user: CurrentUser) => user.role === "PROJECT_MANAGER" || user.role === "SUPER_ADMIN";

/** What each of the client's requirements has been sent to, for the people who can read the client. */
export async function listDispatches(user: CurrentUser, clientId: string): Promise<{ items: RequirementDispatchDTO[]; canSend: boolean }> {
  const { client, rights } = await loadVisible(user, clientId);
  requireFull(rights, "this client's requirements");
  const rows: any[] = await RequirementDispatch.find({ client: client._id }).populate("department", "name color").populate("task", "taskNumber status").populate("assignees", USER_REF_FIELDS).lean();
  return {
    canSend: REQUIREMENT_DISPATCH_ENABLED && mayDispatch(user) && client.status !== "ARCHIVED",
    items: rows.map((r) => ({
      requirementId: String(r.requirement),
      work: r.work ?? "",
      assignees: (r.assignees ?? []).map(toUserRef).filter(Boolean),
      department: { id: String(r.department?._id), name: r.department?.name ?? "Department", color: r.department?.color ?? "#16a34a" },
      task: r.task?._id ? { id: String(r.task._id), taskNumber: r.task.taskNumber, status: r.task.status } : null,
      checklist: r.checklist ?? [], startDate: iso(r.startDate), deadline: iso(r.deadline), priority: r.priority,
    })),
  };
}

/**
 * Sends a service requirement to one or more departments. Each becomes a task owned by that department's head,
 * with its own work description, the Project Manager's checklist and timeline. The head then decides how to run
 * it, and can raise tickets from the task. All departments are checked first, then everything is created together.
 */
export async function dispatchRequirement(user: CurrentUser, clientId: string, requirementId: string, input: DispatchRequirementInput) {
  if (!REQUIREMENT_DISPATCH_ENABLED) throw forbidden("Sending services to departments is switched off. Departments get each service's checklist automatically.");
  if (!mayDispatch(user)) throw forbidden("Only a Project Manager can send a requirement to a department");
  const { client, rights } = await loadVisible(user, clientId);
  requireFull(rights, "this client's requirements");
  if (client.status === "ARCHIVED") throw unprocessable("Reactivate this client first");
  const req: any = await ClientServiceRequirement.findOne({ _id: oid(requirementId), client: client._id, isActive: true }).lean();
  if (!req) throw notFound("Requirement not found");
  if (req.status === "NOT_PROCEEDING") throw unprocessable("This service is not proceeding");
  const label = serviceLabel(req.serviceType);

  const already = new Set((await RequirementDispatch.find({ requirement: req._id }).select("department").lean()).map((d: any) => String(d.department)));
  const plan: { item: DispatchRequirementInput["items"][number]; dept: any; head: any; people: any[]; taskId: Types.ObjectId }[] = [];
  const errors: Record<string, string> = {};
  for (const [n, item] of input.items.entries()) {
    const fail = (m: string) => { errors[`items.${n}.department`] = m; };
    const dept: any = await Department.findById(item.department).select("name head status").lean();
    if (!dept || dept.status !== "ACTIVE") { fail("Choose an active department"); continue; }
    if (already.has(String(dept._id))) { fail(`${dept.name} already has this service`); continue; }
    // The department's head owns the task: the one named on this client, else the department's own head.
    const named: any = await ClientDepartment.findOne({ client: client._id, department: dept._id }).select("head").lean();
    const headId = named?.head ?? dept.head;
    const head: any = headId ? await User.findById(headId).select("name status").lean() : null;
    const activeHead = head && head.status === "ACTIVE" ? head : null;
    // Optional people from that department. Nobody picked means the head holds the task, so a head is needed only then.
    const ids = [...new Set(item.assignees)];
    if (!ids.length && !activeHead) { fail(`${dept.name} has no active Department Head. Pick the people who will do the work, or assign a head on the client's Departments tab.`); continue; }
    const people: any[] = ids.length ? await User.find({ _id: { $in: ids.map(oid) } }).select("name status department").lean() : [];
    const bad = people.length !== ids.length ? "A selected person was not found" : people.find((p) => p.status !== "ACTIVE") ? "A selected person is inactive" : people.find((p) => String(p.department ?? "") !== String(dept._id)) ? `Everyone must belong to ${dept.name}` : "";
    if (bad) { errors[`items.${n}.assignees`] = bad; continue; }
    plan.push({ item, dept, head: activeHead, people: ids.map((id) => people.find((p) => String(p._id) === id)), taskId: new Types.ObjectId() });
  }
  if (Object.keys(errors).length) throw unprocessable(Object.values(errors)[0], errors);

  const made: { taskId: Types.ObjectId; number: string; dept: any; head: any; people: any[]; item: (typeof plan)[number]["item"] }[] = [];
  await withTransaction(async (session: ClientSession | undefined) => {
    for (const p of plan) {
      const start = new Date(`${p.item.startDate}T00:00:00.000Z`);
      const due = new Date(`${p.item.deadline}T23:59:59.000Z`);
      // The unique index on requirement + department makes this the single winner of a double click.
      try {
        await RequirementDispatch.create([{ client: client._id, requirement: req._id, department: p.dept._id, task: p.taskId, work: p.item.work, assignees: p.people.map((x) => x._id), checklist: p.item.checklist, startDate: start, deadline: due, priority: p.item.priority, instructions: p.item.instructions, sentBy: oid(user.id) }], { session });
      } catch (err) {
        if ((err as { code?: number }).code === 11000) throw conflict(`${p.dept.name} already has this service. Reload and try again.`);
        throw err;
      }
      const number = await generateTaskNumber();
      await Task.create([{
        _id: p.taskId, taskNumber: number, title: `${label} · ${p.dept.name}: ${client.name}`.slice(0, 200),
        description: [`Your part: ${p.item.work}`, req.summary && `Service: ${req.summary}`, p.item.instructions, `Client: ${client.name} (${client.clientCode})`].filter(Boolean).join("\n\n").slice(0, 10000),
        project: null, department: p.dept._id, status: "TODO", priority: p.item.priority, owner: (p.people[0] ?? p.head)._id, assignedBy: oid(user.id),
        // The head stays on the task as a collaborator when staff were picked, so they can follow and review it.
        collaborators: p.people.length ? [...p.people.slice(1).map((x) => x._id), ...(!p.head || p.people.some((x) => String(x._id) === String(p.head._id)) ? [] : [p.head._id])] : [],
        startDate: start, dueDate: due, workApproval: { status: "NOT_REQUIRED" }, approvalRequired: true, approvalMode: "DEPARTMENT", createdBy: oid(user.id),
        checklist: p.item.checklist.map((text) => ({ text })),
      }], { session });
      made.push({ taskId: p.taskId, number, dept: p.dept, head: p.head, people: p.people, item: p.item });
    }
  });

  for (const m of made) {
    await TaskActivity.create({ task: m.taskId, project: null, actor: oid(user.id), action: "CREATED", message: `Sent ${label} for ${client.name} to ${m.dept.name}: ${m.item.work.slice(0, 200)}` });
    await recordAudit({ actorId: user.id, action: "client.requirement_dispatch", entityType: "Client", entityId: client._id, summary: `${user.name} sent ${label} for ${client.clientCode} to ${m.dept.name} as ${m.number} (${m.item.work.slice(0, 120)}), ${m.item.startDate} → ${m.item.deadline}` });
    const detail = `${client.name} · ${m.number}. ${m.item.work.slice(0, 160)}. ${m.item.checklist.length} checklist item(s), ${m.item.startDate} → ${m.item.deadline}.`;
    // Whoever does the work gets an action; the Department Head is always told, whatever the Project Manager chose.
    const doers = m.people.length ? m.people : [m.head!];
    await notify({ recipients: doers.map((x) => x._id), actorId: user.id, type: "TASK", actionable: true, link: `/tasks/${m.taskId}`, entityType: "Task", entityId: m.taskId, title: `New work: ${label}`, message: `${detail} Review it and raise a ticket if you need help.` });
    if (m.people.length && m.head) {
      await notify({ recipients: [m.head._id], actorId: user.id, type: "TASK", actionable: false, link: `/tasks/${m.taskId}`, entityType: "Task", entityId: m.taskId, title: `New work for ${m.dept.name}: ${label}`, message: `${detail} Assigned to ${m.people.map((x) => x.name).join(", ")}.` });
    }
  }
  return { tasks: made.map((m) => ({ taskId: String(m.taskId), taskNumber: m.number, department: m.dept.name })) };
}
