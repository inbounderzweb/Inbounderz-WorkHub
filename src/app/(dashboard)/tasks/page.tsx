import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { TasksView } from "@/components/tasks/tasks-view";

export const metadata: Metadata = { title: "All Tasks" };

export default async function AllTasksPage() {
  await requireModulePermission("all-tasks", "task:manage");
  return <TasksView scope="all" />;
}
