"use client";

import { useState } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { TicketFormDialog } from "@/components/tickets/ticket-form-dialog";
import { shiftDay } from "@/lib/content-calendar";
import { formatDay } from "@/lib/dates";
import { api, ApiClientError } from "@/lib/http";

export type PostForTicket = { id: string; title: string; notes: string; date: string };

/**
 * The normal "Raise a ticket" form, filled in from a calendar post. The ticket goes through the usual approval and
 * assignment; the post just remembers it. Mounted only while open.
 */
export function PostTicketDialog({ projectId, post, onClose, onLinked }: { projectId: string; post: PostForTicket; onClose: () => void; onLinked: () => void }) {
  // Built once: the form resets itself whenever this object changes.
  const [initial] = useState(() => {
    const dayBefore = shiftDay(post.date, -1);
    return {
      title: post.title,
      description: post.notes || `Needed for "${post.title}", to be posted on ${formatDay(post.date, "EEEE, d MMMM")}.`,
      // Due the day before, so the work is ready when it has to go out.
      dueDate: dayBefore >= format(new Date(), "yyyy-MM-dd") ? dayBefore : post.date,
    };
  });

  async function link(ticketId: string) {
    try {
      await api(`/api/projects/${projectId}/calendar/${post.id}`, { method: "PATCH", body: { ticket: ticketId } });
      onLinked();
    } catch (err) {
      toast.error(`The ticket was raised but couldn't be linked to the post. ${err instanceof ApiClientError ? err.message : ""}`);
    }
  }

  return <TicketFormDialog open onOpenChange={(o) => !o && onClose()} initialProject={projectId} initialValues={initial} onSaved={(t) => void link(t.id)} />;
}
