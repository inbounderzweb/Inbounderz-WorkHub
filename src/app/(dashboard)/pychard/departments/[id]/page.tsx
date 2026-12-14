import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PychardDepartmentView } from "@/components/pychard/department-view";

export const metadata: Metadata = { title: "Department · Pychard 3D" };

export default async function PychardDepartmentPage({ params }: PageProps<"/pychard/departments/[id]">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  return <PychardDepartmentView id={id} />;
}
