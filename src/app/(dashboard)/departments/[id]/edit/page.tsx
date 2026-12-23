import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EditDepartmentPage } from "@/components/departments/department-form-page";

export const metadata: Metadata = { title: "Edit department" };

export default async function Page({ params }: PageProps<"/departments/[id]/edit">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission("departments", "department:read");
  return <Suspense><EditDepartmentPage id={id} /></Suspense>;
}
