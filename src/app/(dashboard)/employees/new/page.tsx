import type { Metadata } from "next";
import { Suspense } from "react";
import { requireModulePermission } from "@/lib/auth/current-user";
import { NewEmployeePage } from "@/components/employees/employee-form-page";

export const metadata: Metadata = { title: "New employee" };

export default async function Page() {
  await requireModulePermission("employees", "employee:create");
  return <Suspense><NewEmployeePage /></Suspense>;
}
