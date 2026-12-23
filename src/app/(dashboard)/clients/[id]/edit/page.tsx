import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EditClientPage } from "@/components/clients/client-form-page";

export const metadata: Metadata = { title: "Edit client" };

export default async function Page({ params }: PageProps<"/clients/[id]/edit">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission("clients", "client:read");
  return <Suspense><EditClientPage id={id} /></Suspense>;
}
