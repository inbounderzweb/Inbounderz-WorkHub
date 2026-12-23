import type { Metadata } from "next";
import { Suspense } from "react";
import { requireModulePermission } from "@/lib/auth/current-user";
import { NewClientPage } from "@/components/clients/client-form-page";

export const metadata: Metadata = { title: "New client" };

export default async function Page() {
  await requireModulePermission("clients", "client:create");
  return <Suspense><NewClientPage /></Suspense>;
}
