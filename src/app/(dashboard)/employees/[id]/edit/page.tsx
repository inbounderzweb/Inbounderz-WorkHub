import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EditEmployeePage } from "@/components/employees/employee-form-page";

export const metadata: Metadata = { title: "Edit employee" };

export default async function Page({ params }: PageProps<"/employees/[id]/edit">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission("employees", "employee:read");
  return <Suspense><EditEmployeePage id={id} /></Suspense>;
}
