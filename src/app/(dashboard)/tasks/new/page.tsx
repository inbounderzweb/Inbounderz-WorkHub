import type { Metadata } from "next";
import { Suspense } from "react";
import { requireModulePermission } from "@/lib/auth/current-user";
import { NewTaskPage } from "@/components/tasks/task-form-page";

export const metadata: Metadata = { title: "New task" };

export default async function Page() {
  await requireModulePermission(["all-tasks", "my-tasks", "projects"], "task:read");
  return <Suspense><NewTaskPage /></Suspense>;
}
