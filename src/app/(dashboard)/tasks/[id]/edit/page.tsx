import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EditTaskPage } from "@/components/tasks/task-form-page";

export const metadata: Metadata = { title: "Edit task" };

export default async function Page({ params }: PageProps<"/tasks/[id]/edit">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission(["all-tasks", "my-tasks"], "task:read");
  return <Suspense><EditTaskPage id={id} /></Suspense>;
}
