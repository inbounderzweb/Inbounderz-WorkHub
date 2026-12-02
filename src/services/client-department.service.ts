import "server-only";
import type { z } from "zod";
import type { CurrentUser } from "@/lib/auth/current-user";
import { forbidden, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { withTransaction } from "@/lib/transaction";
import type { syncClientDepartmentsSchema } from "@/lib/validations/client-department";
import { ClientDepartment, Department, User } from "@/models";
import type { ClientDepartmentsDTO } from "@/types/dto";
import { loadVisible, requireFull } from "./client-core";
import { toUserRef, USER_REF_FIELDS } from "./mappers";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

const HEAD_ROLES = ["DEPARTMENT_HEAD", "TEAM_LEADER"];
const mayAssignHead = (user: CurrentUser) => user.role === "PROJECT_MANAGER" || user.role === "SUPER_ADMIN";

async function load(clientId: any) {
  return ClientDepartment.find({ client: clientId }).sort({ createdAt: 1 }).populate("department", "name color").populate("head", `${USER_REF_FIELDS} status`).lean() as Promise<any[]>;
}

export async function listClientDepartments(user: CurrentUser, clientId: string): Promise<ClientDepartmentsDTO> {
  const { client, rights } = await loadVisible(user, clientId);
  requireFull(rights, "this client's departments");
  const all = await load(client._id);
  // Only the Project Manager, Sales and Admin see every department. A head sees just the ones assigned to them.
  const seesAll = ["SUPER_ADMIN", "PROJECT_MANAGER", "SALES_EXECUTIVE"].includes(user.role) || String(client.salesOwner?._id ?? client.salesOwner ?? "") === user.id;
  const headedIds = seesAll ? [] : (await Department.find({ head: oid(user.id) }).select("_id").lean()).map((d: any) => String(d._id));
  const rows = seesAll ? all : all.filter((r) => (r.head ? String(r.head._id) === user.id : headedIds.includes(String(r.department?._id))));
  return {
    items: rows.map((r) => ({
      id: String(r._id),
      department: { id: String(r.department?._id), name: r.department?.name ?? "Department", color: r.department?.color ?? "#16a34a" },
      requirements: r.requirements ?? "",
      head: r.head ? { user: toUserRef(r.head)!, active: r.head.status === "ACTIVE" } : null,
    })),
    can: { edit: rights.update && client.status !== "ARCHIVED", assignHead: rights.update && mayAssignHead(user) && client.status !== "ARCHIVED" },
  };
}

/** Departments of this client that still lack an active head. Empty when none were added. */
export async function clientDepartmentGaps(clientId: any): Promise<{ department: string; reason: string }[]> {
  return (await load(clientId))
    .filter((r) => !r.head || r.head.status !== "ACTIVE")
    .map((r) => ({ department: r.department?.name ?? "Department", reason: r.head ? `${r.head.name} is inactive` : "Department Head not assigned" }));
}

/** Replaces the client's department list. Only the Project Manager or an Admin can set or change a person. */
export async function syncClientDepartments(user: CurrentUser, clientId: string, input: z.output<typeof syncClientDepartmentsSchema>): Promise<ClientDepartmentsDTO> {
  const { client, rights } = await loadVisible(user, clientId);
  requireFull(rights, "this client's departments");
  if (!rights.update) throw forbidden("You cannot edit this client");
  if (client.status === "ARCHIVED") throw unprocessable("Reactivate this client first");
  const items = input.departments;
  const ids = items.map((i) => i.department);
  if (new Set(ids).size !== ids.length) throw unprocessable("A department was selected twice", { departments: "Duplicate department" });
  const depts: any[] = await Department.find({ _id: { $in: ids.map(oid) } }).select("name status").lean();
  if (depts.length !== ids.length) throw unprocessable("A selected department was not found", { departments: "Department not found" });
  const inactive = depts.find((d) => d.status !== "ACTIVE");
  if (inactive) throw unprocessable(`${inactive.name} is not active`, { departments: `${inactive.name} is not active` });

  const existing: any[] = await ClientDepartment.find({ client: client._id }).lean();
  const before = new Map(existing.map((e) => [String(e.department), e]));
  const newlyNamed: { head: string; department: string; requirements: string }[] = [];
  const edited: { head: string; department: string; requirements: string }[] = [];
  const canAssign = mayAssignHead(user);

  // Validate every head first so a bad one saves nothing.
  const heads = new Map<string, any>();
  for (const [i, it] of items.entries()) {
    if (!it.head || !canAssign) continue;
    if (String(before.get(it.department)?.head ?? "") === it.head) continue;
    const p: any = await User.findById(it.head).select("name status department role").populate("role", "key").lean();
    const key = `items.${i}.head`;
    if (!p || p.status !== "ACTIVE") throw unprocessable("Choose an active person", { [`departments.${i}.head`]: "Choose an active person" });
    if (String(p.department ?? "") !== it.department) throw unprocessable(`${p.name} is not in that department`, { [`departments.${i}.head`]: `${p.name} is not in that department` });
    if (!HEAD_ROLES.includes(p.role?.key)) throw unprocessable(`${p.name} is not a Department Head or Team Leader`, { [`departments.${i}.head`]: "Choose a Department Head or Team Leader" });
    heads.set(it.department, p); void key;
  }

  await withTransaction(async (session) => {
    for (const it of items) {
      const prev = before.get(it.department);
      const set: Record<string, unknown> = { requirements: it.requirements };
      if (canAssign) {
        if (!it.head) Object.assign(set, { head: null, headAssignedBy: null });
        else if (String(prev?.head ?? "") !== it.head) { Object.assign(set, { head: oid(it.head), headAssignedBy: oid(user.id) }); newlyNamed.push({ head: it.head, department: it.department, requirements: it.requirements }); }
      }
      // A head who already owns the department hears about changed requirements.
      if (prev?.head && String(prev.head) === String(set.head ?? prev.head) && it.head !== null && (prev.requirements ?? "") !== it.requirements) edited.push({ head: String(prev.head), department: it.department, requirements: it.requirements });
      await ClientDepartment.updateOne({ client: client._id, department: oid(it.department) }, { $set: set, $setOnInsert: { createdBy: oid(user.id) } }, { upsert: true, session });
    }
    await ClientDepartment.deleteMany({ client: client._id, department: { $nin: ids.map(oid) } }, { session });
  });

  await recordAudit({ actorId: user.id, action: "client.departments_update", entityType: "Client", entityId: client._id, summary: `${user.name} set ${client.clientCode}'s departments: ${depts.map((d) => d.name).join(", ") || "none"}` });
  const nameOf = (id: string) => depts.find((x) => String(x._id) === id)?.name ?? "the";
  const link = `/clients/${client._id}`;
  for (const n of newlyNamed) {
    await notify({ recipients: [n.head], actorId: user.id, type: "PROJECT", actionable: true, link, entityType: "Client", entityId: client._id, title: `You are the Department Head for ${client.name}`, message: `${user.name} named you responsible for ${nameOf(n.department)} on ${client.name}.${n.requirements ? ` Requirements: ${n.requirements.slice(0, 200)}` : ""} Open the client to review it.` });
  }
  for (const e of edited) {
    await notify({ recipients: [e.head], actorId: user.id, type: "PROJECT", actionable: true, link, entityType: "Client", entityId: client._id, title: `Requirements updated for ${client.name}`, message: `${nameOf(e.department)}: ${e.requirements.slice(0, 200)}` });
  }
  // The Sales owner follows who was put in charge.
  if (newlyNamed.length) {
    await notify({ recipients: [client.salesOwner?._id ?? client.salesOwner], actorId: user.id, type: "PROJECT", actionable: false, link, entityType: "Client", entityId: client._id, title: `Department Heads assigned for ${client.name}`, message: `${user.name} assigned ${newlyNamed.map((n) => nameOf(n.department)).join(", ")}.` });
  }
  return listClientDepartments(user, clientId);
}
