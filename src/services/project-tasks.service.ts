import "server-only";
import { addDays, format } from "date-fns";
import type { CurrentUser } from "@/lib/auth/current-user";
import { notify } from "@/lib/notify";
import { Department, Project, ProjectDepartment, ProjectMember, ProjectService, Task, User } from "@/models";
import { oid } from "./scope";
import { scopeToDepartments } from "./service-type.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Work goes straight to the people on a project: everyone the Project Manager allocated from a department gets
 * their own task, in their My Tasks. A department with nobody allocated gives its task to its Department Head.
 * Nobody else creates tasks (only Project Managers hold `task:create`); the team raises tickets when they need
 * something.
 *
 * Safe to call again at any time: a person who already has an open or finished task for that department on the
 * project gets no second one. Called on project creation, when people or departments are added later.
 */

/** Project states in which work can be handed out. Handover drafts and closed projects get nothing. */
const WORKING = ["PLANNING", "ACTIVE", "ON_HOLD", "PM_ACCEPTED"];
/** Project roles that do the work (Observers only watch). */
const DOERS = ["LEAD", "MEMBER", "REVIEWER"] as ("LEAD" | "MEMBER" | "REVIEWER")[];

const day = (d: unknown) => (d ? format(new Date(d as string), "yyyy-MM-dd") : null);

export async function createAllocationTasks(
  user: CurrentUser,
  projectId: unknown,
  only: { departments?: string[]; users?: string[] } = {},
): Promise<{ created: number; skipped: number; unassigned: string[] }> {
  const project: any = await Project.findById(projectId)
    .select("name code client description departments departmentMessages startDate endDate priority approvalMode status isArchived manager")
    .lean();
  const out = { created: 0, skipped: 0, unassigned: [] as string[] };
  if (!project || project.isArchived || !WORKING.includes(project.status)) return out;

  // Handover projects carry their departments' work in ProjectDepartment rows (assigned to the head on accept).
  if (await ProjectDepartment.exists({ project: project._id })) return out;

  const { createTask } = await import("./task.service");
  const deptIds: string[] = (project.departments ?? []).map(String).filter((d: string) => !only.departments || only.departments.includes(d));
  const [departments, members] = await Promise.all([
    Department.find({ _id: { $in: deptIds.map(oid) } }).select("name head status").lean() as Promise<any[]>,
    ProjectMember.find({ project: project._id, isActive: true, projectRole: { $in: DOERS }, department: { $in: deptIds.map(oid) } }).select("user department").lean() as Promise<any[]>,
  ]);
  const services: any[] = await ProjectService.find({ project: project._id }).select("serviceType").lean();
  const checklistFor = async (departmentId: string) => {
    if (!services.length) return [];
    const { deliveryFor } = await import("./service-type.service");
    const delivery = await deliveryFor(services.map((s) => s.serviceType));
    return [...new Set(services.flatMap((s) => {
      const d = delivery.get(s.serviceType);
      return d?.departments.some((x) => x.id === departmentId) ? d.checklist : [];
    }))].slice(0, 50);
  };

  for (const dept of departments) {
    if (dept.status !== "ACTIVE") continue;
    const id = String(dept._id);
    let people = members.filter((m) => String(m.department) === id).map((m) => String(m.user));
    if (!people.length && !only.users) people = dept.head ? [String(dept.head)] : [];
    if (only.users) people = people.filter((p) => only.users!.includes(p));
    if (!people.length) { if (!only.users) out.unassigned.push(dept.name); continue; }

    const message = (project.departmentMessages ?? []).find((m: any) => String(m.department) === id)?.message ?? "";
    // Only this department's part of the description: not what other departments were asked to do.
    const about = await scopeToDepartments(project.description ?? "", [id]);
    const description = [
      message ? `Instructions for ${dept.name}: ${message}` : "",
      about ? `About the project: ${about}` : "",
      project.client ? `Client: ${project.client}` : "",
    ].filter(Boolean).join("\n\n");
    const checklist = await checklistFor(id);
    const start = day(project.startDate);
    let due = day(project.endDate);
    if (start && due && due < start) due = day(addDays(new Date(project.startDate), 1));

    for (const person of people) {
      const has = await Task.exists({ project: project._id, department: dept._id, status: { $ne: "CANCELLED" }, $or: [{ owner: oid(person) }, { collaborators: oid(person) }] });
      if (has) { out.skipped++; continue; }
      const u: any = await User.findById(person).select("status").lean();
      if (u?.status !== "ACTIVE") { out.skipped++; continue; }
      try {
        await createTask(user, {
          project: String(project._id), department: id, owner: person,
          title: `${project.name}: ${dept.name} work`.slice(0, 200),
          description, checklist, status: "TODO", priority: project.priority ?? "MEDIUM",
          startDate: start ?? "", dueDate: due ?? "", estimatedHours: null,
          collaborators: [], dependencies: [], approvalRequired: true, approvalMode: project.approvalMode ?? "DEPARTMENT",
          requestProjectApproval: false,
        } as any);
        out.created++;
      } catch (err) {
        console.error("[project-tasks] could not create a task for", person, "in", dept.name, err);
        out.skipped++;
      }
    }
  }

  if (out.unassigned.length) {
    await notify({
      recipients: [project.manager], actorId: null, type: "PROJECT", actionable: true, link: `/projects/${project._id}`, entityType: "Project", entityId: project._id,
      title: `No one to give ${project.code}'s work to`,
      message: `${out.unassigned.join(", ")} ${out.unassigned.length === 1 ? "has" : "have"} nobody allocated and no Department Head. Allocate someone in the Team tab and their task is created.`,
    });
  }
  return out;
}
