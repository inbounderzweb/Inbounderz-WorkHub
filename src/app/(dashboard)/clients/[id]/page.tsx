import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { ClientDetail } from "@/components/clients/client-detail";

export const metadata: Metadata = { title: "Client" };

export default async function ClientPage({ params }: PageProps<"/clients/[id]">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission("clients", "client:read");
  return <ClientDetail id={id} />;
}
