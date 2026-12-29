import "server-only";
import { forbidden, unprocessable } from "@/lib/api";
import type { CurrentUser } from "@/lib/auth/current-user";
import { hasPermission } from "@/lib/permissions";
import { createProjectSchema } from "@/lib/validations/project";
import type { QuickWorkData } from "@/lib/validations/quick-work";
import { createTaskSchema } from "@/lib/validations/task";
import { Department, Project, ProjectMember, ServiceTypeOption, Task, User } from "@/models";
import { createProject } from "./project.service";
import { createTask } from "./task.service";
import { ensureServiceTypes } from "./service-type.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Creates one Quick work task. For a new project, the project is made first (only the chosen department, the
 * chosen employee allocated, no generic department tasks) and removed again if the task can't be created, so a
 * failed attempt never leaves an empty project behind. All the usual task rules apply (createTask).
 */
export async function createQuickWork(user: CurrentUser, input: QuickWorkData): Promise<{ taskId: string; taskNumber: string; projectId: string; projectCreated: boolean }> {
  if (!hasPermission(user, "task:create")) throw forbidden("Only a Project Manager can create work. Raise a ticket if you need something.");

  await ensureServiceTypes();
  if (!(await ServiceTypeOption.exists({ key: input.serviceType, isActive: true }))) {
    throw unprocessable("This service isn't offered any more", { serviceType: "Pick another service" });
  }
  const dept: any = await Department.findById(input.department).select("name status head").lean();
  if (!dept || dept.status !== "ACTIVE") throw unprocessable("Pick an active department", { department: "Department not found or archived" });

  let projectId = input.project;
  let created = false;
  if (input.projectMode === "NEW") {
    if (!hasPermission(user, "project:manage")) throw forbidden("You can't create projects; pick an existing one");
    if (input.owner) {
      const owner: any = await User.findById(input.owner).select("status department").lean();
      const inDept = owner && (String(owner.department) === input.department || String(dept.head) === input.owner);
      if (!owner || owner.status !== "ACTIVE" || !inDept) throw unprocessable(`Pick an active employee from ${dept.name}`, { owner: `Not an active member of ${dept.name}` });
    }
    const today = new Date().toISOString().slice(0, 10);
    const project = await createProject(user, createProjectSchema.parse({
      name: input.projectName,
      clientRef: input.clientRef,
      departments: [input.department],
      status: "ACTIVE",
      priority: input.priority,
      startDate: today,
      endDate: input.dueDate && input.dueDate >= today ? input.dueDate : "",
      description: `Quick work: ${input.title}`,
      members: input.owner && String(dept.head) !== input.owner ? [{ user: input.owner, department: input.department }] : [],
    }), { skipAllocationTasks: true });
    projectId = project.id;
    created = true;
  }

  try {
    const task = await createTask(user, createTaskSchema.parse({
      project: projectId,
      department: input.department,
      owner: input.owner,
      title: input.title,
      description: input.description,
      dueDate: input.dueDate,
      priority: input.priority,
    }));
    await Task.updateOne({ _id: task.id }, { quickWork: true, serviceType: input.serviceType });
    return { taskId: task.id, taskNumber: task.taskNumber, projectId: projectId!, projectCreated: created };
  } catch (err) {
    if (created) await Promise.all([Project.deleteOne({ _id: projectId }), ProjectMember.deleteMany({ project: projectId })]);
    throw err;
  }
}
