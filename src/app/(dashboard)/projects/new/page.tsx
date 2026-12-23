import type { Metadata } from "next";
import { Suspense } from "react";
import { requireModulePermission } from "@/lib/auth/current-user";
import { NewProjectPage } from "@/components/projects/project-form-page";

export const metadata: Metadata = { title: "New project" };

export default async function Page() {
  await requireModulePermission("projects", "project:manage");
  return <Suspense><NewProjectPage /></Suspense>;
}
