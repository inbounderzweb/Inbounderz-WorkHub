"use client";

import Link from "next/link";
import useSWR from "swr";
import { Ticket } from "lucide-react";
import { TicketStatusBadge } from "@/components/shared/badges";
import { EmptyState } from "@/components/shared/states";
import { UserAvatar } from "@/components/shared/user-avatar";
import { fetcher, qs } from "@/lib/http";
import type { TicketDTO } from "@/types/dto";

export function useWorkTickets(link: { project?: string; task?: string }, enabled = true) {
  return useSWR<TicketDTO[]>(enabled ? `/api/tickets/by-work${qs(link)}` : null, fetcher);
}

/** Issues and small changes raised against a project or task. */
export function WorkTicketList({ tickets, showTask = false }: { tickets: TicketDTO[] | undefined; showTask?: boolean }) {
  if (!tickets) return <p className="px-4 py-6 text-sm text-muted-foreground">Loading tickets…</p>;
  if (!tickets.length) return <EmptyState icon={Ticket} title="No tickets" description="Tickets you raise, work on or manage show up here." className="py-6" />;
  return (
    <ul className="divide-y">
      {tickets.map((t) => (
        <li key={t.id}>
          <Link href={`/tickets/${t.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40">
            <Ticket className="size-4 shrink-0 text-muted-foreground" />
            <span className="font-mono text-xs text-muted-foreground">{t.ticketNumber}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{t.title}</span>
              {showTask && t.task ? <span className="block truncate text-xs text-muted-foreground">{t.task.taskNumber} · {t.task.title}</span> : null}
            </span>
            {t.assignee ? <UserAvatar name={t.assignee.name} size="sm" /> : null}
            <TicketStatusBadge status={t.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
