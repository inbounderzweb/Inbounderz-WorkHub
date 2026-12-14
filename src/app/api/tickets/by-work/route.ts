import { assertObjectId, unprocessable, withAuth } from "@/lib/api";
import { listWorkTickets } from "@/services/ticket.service";

/** Tickets linked to one project (?project=) or one task (?task=) that the viewer may see. */
export const GET = withAuth(async (req, _ctx, user) => {
  const project = req.nextUrl.searchParams.get("project") ?? "";
  const task = req.nextUrl.searchParams.get("task") ?? "";
  if (!project && !task) throw unprocessable("Choose a project or a task");
  if (project) assertObjectId(project, "project");
  if (task) assertObjectId(task, "task");
  return listWorkTickets(user, { project: project || undefined, task: task || undefined });
}, { permission: "ticket:create" });
