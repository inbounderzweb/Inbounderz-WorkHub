"use client";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { FormRoute, RecordForm } from "@/components/shared/form-route";
import { fetcher } from "@/lib/http";
import type { TaskDetailDTO, TicketDetailDTO } from "@/types/dto";
import { TicketFormDialog } from "./ticket-form-dialog";

const refresh = (k: unknown) => typeof k === "string" && (k.startsWith("/api/tickets") || k.startsWith("/api/tasks") || k.startsWith("/api/projects"));
const objectId = (v: string | null) => (v && /^[a-f\d]{24}$/i.test(v) ? v : undefined);

/** `?project=` preselects the project; `?task=` raises it from that task (linked automatically). */
export function NewTicketPage() {
  const q = useSearchParams();
  const { mutate } = useSWRConfig();
  const projectId = objectId(q.get("project"));
  const taskId = objectId(q.get("task"));
  const { data: task, error } = useSWR<TaskDetailDTO>(taskId ? `/api/tasks/${taskId}` : null, fetcher, { revalidateOnFocus: false });
  // Same identity for the whole visit: the form resets itself when it changes.
  const initialTask = useMemo(() => (task ? { id: task.id, label: `${task.taskNumber} · ${task.title}` } : undefined), [task]);
  if (taskId && !task && !error) return null;
  return (
    <FormRoute
      fallback={taskId ? `/tasks/${taskId}` : projectId ? `/projects/${projectId}` : "/tickets"}
      draftId={`ticket:new:${taskId ?? projectId ?? ""}`}
      render={({ onOpenChange, saved }) => (
        <TicketFormDialog
          open onOpenChange={onOpenChange} initialTask={initialTask} initialProject={initialTask ? undefined : projectId}
          onSaved={(t) => { void mutate(refresh); saved(`/tickets/${t.id}`); }}
        />
      )}
    />
  );
}

export function EditTicketPage({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  return (
    <RecordForm<TicketDetailDTO> url={`/api/tickets/${id}`} title="ticket" canEdit={(t) => t.can.edit}>
      {(ticket) => (
        <FormRoute fallback={`/tickets/${id}`} draftId={`ticket:${id}`} draftVersion={ticket.updatedAt} render={({ onOpenChange, saved }) => (
          <TicketFormDialog open onOpenChange={onOpenChange} ticket={ticket} onSaved={() => { void mutate(refresh); saved(); }} />
        )} />
      )}
    </RecordForm>
  );
}
