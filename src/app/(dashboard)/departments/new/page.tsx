import type { Metadata } from "next";
import { Suspense } from "react";
import { requireModulePermission } from "@/lib/auth/current-user";
import { NewDepartmentPage } from "@/components/departments/department-form-page";

export const metadata: Metadata = { title: "New department" };

export default async function Page() {
  await requireModulePermission("departments", "department:create");
  return <Suspense><NewDepartmentPage /></Suspense>;
}
