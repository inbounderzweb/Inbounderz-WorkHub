import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { ClientsView } from "@/components/clients/clients-view";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
  await requireModulePermission("clients", "client:read");
  return <ClientsView />;
}
