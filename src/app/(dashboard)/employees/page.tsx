import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EmployeesView } from "@/components/employees/employees-view";

export const metadata: Metadata = { title: "Employees" };

export default async function EmployeesPage() {
  await requireModulePermission("employees", "employee:read");
  return <EmployeesView />;
}
