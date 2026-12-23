import type { Metadata } from "next";
import { Suspense } from "react";
import { requireModulePermission } from "@/lib/auth/current-user";
import { NewTicketPage } from "@/components/tickets/ticket-form-page";

export const metadata: Metadata = { title: "Raise ticket" };

export default async function Page() {
  await requireModulePermission(["tickets", "my-tasks"], "ticket:create");
  return <Suspense><NewTicketPage /></Suspense>;
}
