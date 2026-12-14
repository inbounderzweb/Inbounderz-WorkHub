"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import type { ProjectDetailDTO } from "@/types/dto";
import { AssignHeadDialog } from "./assign-head-dialog";

/**
 * The Project Manager's approval gate. It lists every department that stays on the project and whether it
 * has an active Department Head. Approval is only offered once all of them do; the server enforces the same rule.
 */
export function ProjectApprovalDialog({ projectId, open, onOpenChange, onApproved }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void; onApproved: () => void }) {
  const { data: project, error, isLoading, mutate } = useSWR<ProjectDetailDTO>(open ? `/api/projects/${projectId}` : null, fetcher);
  const [picking, setPicking] = useState<{ rowId: string; departmentId: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = (project?.departmentRequests ?? []).filter((r) => r.review.status !== "REJECTED");
  const missing = rows.filter((r) => !r.head || !r.head.active);
  const ready = !!project && !missing.length;

  async function approve() {
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/handover`, { method: "POST", body: { action: "accept" } });
      toast.success("Approved. The client is active and the Department Heads were notified.");
      onOpenChange(false); onApproved();
    } catch (err) {
      handleFormError(err);
      if (err instanceof ApiClientError) mutate();
    } finally { setBusy(false); }
  }

  return <>
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Approve {project?.name ?? "this project"}?</DialogTitle>
          <DialogDescription>Once approved, this client/project will become active and the relevant team members will be able to access the project. Before proceeding, let&rsquo;s make sure every required department has an assigned Department Head who will take ownership of the work.</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">Could not load the departments. <button type="button" className="underline" onClick={() => mutate()}>Retry</button></p> : isLoading || !project ? <p className="text-sm text-muted-foreground">Checking department ownership…</p> : <>
          {missing.length ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" /> Department Ownership Missing!</p>
            <p className="mt-1">Some departments do not have an assigned Department Head. Who will take responsibility for this project&rsquo;s execution and coordinate the team?</p>
          </div> : null}
          {rows.length ? <ul className="divide-y rounded-lg border text-sm">
            {rows.map((r) => {
              const ok = !!r.head && r.head.active;
              return <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="flex items-center gap-2">
                  {ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <AlertTriangle className="size-4 text-amber-600" />}
                  <span><span className="font-medium">{r.department.name}</span> – {ok ? `${r.head!.user.name} assigned` : r.head ? `${r.head.user.name} is inactive` : "Department Head not assigned."}</span>
                </span>
                {r.can.assignHead ? <Button size="sm" variant="outline" onClick={() => setPicking({ rowId: r.id, departmentId: r.department.id, name: r.department.name })}>{r.head ? "Change" : "Assign"}</Button> : null}
              </li>;
            })}
          </ul> : <p className="text-sm text-muted-foreground">No departments were requested, so nothing needs an owner.</p>}
        </>}
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" disabled={busy} onClick={() => { onOpenChange(false); setTimeout(() => document.getElementById("project-departments")?.scrollIntoView({ behavior: "smooth" }), 100); }}>Review Departments</Button>
          <div className="flex gap-2">
            {missing.length ? <Button variant="secondary" disabled={busy} onClick={() => { const r = missing[0]; setPicking({ rowId: r.id, departmentId: r.department.id, name: r.department.name }); }}>Assign Department Head</Button> : null}
            <Button disabled={!ready || busy} onClick={approve}>{busy ? <Spinner /> : null} Yes, approve it</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AssignHeadDialog projectId={projectId} target={picking} onClose={() => setPicking(null)} onAssigned={() => { mutate(); onApproved(); }} />
  </>;
}
