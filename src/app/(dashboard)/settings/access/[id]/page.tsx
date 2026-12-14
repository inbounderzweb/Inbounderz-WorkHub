import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { UserAccessDetail } from "@/components/access/user-access-detail";

export const metadata: Metadata = { title: "Employee access" };

export default async function EmployeeAccessPage({ params }: PageProps<"/settings/access/[id]">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requirePermission("settings:manage");
  return <UserAccessDetail id={id} />;
}
