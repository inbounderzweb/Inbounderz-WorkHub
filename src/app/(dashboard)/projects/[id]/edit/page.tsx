import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EditProjectPage } from "@/components/projects/project-form-page";

export const metadata: Metadata = { title: "Edit project" };

export default async function Page({ params }: PageProps<"/projects/[id]/edit">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission("projects", "project:read");
  return <Suspense><EditProjectPage id={id} /></Suspense>;
}
