import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireModulePermission } from "@/lib/auth/current-user";
import { TicketDetail } from "@/components/tickets/ticket-detail";

export const metadata: Metadata = { title: "Ticket" };

export default async function TicketPage({ params }: PageProps<"/tickets/[id]">) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  await requireModulePermission(["tickets", "my-tasks"], "ticket:create");
  return <TicketDetail id={id} />;
}
