import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { EditTicketPage } from "@/components/tickets/ticket-form-page";

export const metadata: Metadata = { title: "Edit ticket" };

export default async function Page({ params }: PageProps<"/tickets/[id]/edit">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission(["tickets", "my-tasks"], "ticket:create");
  return <Suspense><EditTicketPage id={id} /></Suspense>;
}
