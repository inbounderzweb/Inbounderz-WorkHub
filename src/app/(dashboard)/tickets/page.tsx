import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { TicketsView } from "@/components/tickets/tickets-view";

export const metadata: Metadata = { title: "Tickets" };

export default async function TicketsPage({ searchParams }: PageProps<"/tickets">) {
  await requireModulePermission("tickets", "ticket:create");
  const { scope } = await searchParams;
  // No tab in the link: open where tickets are waiting on this person (to approve / assigned to them).
  return <TicketsView initialScope={scope === "queue" || scope === "assigned" || scope === "employee" || scope === "department" || scope === "raised" ? scope : undefined} />;
}
