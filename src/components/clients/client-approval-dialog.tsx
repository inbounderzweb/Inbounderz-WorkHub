"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api, fetcher } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import type { ClientDepartmentsDTO, ClientDTO } from "@/types/dto";

/** Approves a prospect client after checking that each of its departments has a responsible person. */
export function ClientApprovalDialog({ client, open, onOpenChange, onAssign, onApproved }: { client: ClientDTO; open: boolean; onOpenChange: (o: boolean) => void; onAssign: () => void; onApproved: () => void }) {
  const { data, error, mutate } = useSWR<ClientDepartmentsDTO>(open ? `/api/clients/${client.id}/departments` : null, fetcher);
  const [busy, setBusy] = useState(false);
  const missing = (data?.items ?? []).filter((i) => !i.head || !i.head.active);

  async function approve() {
    setBusy(true);
    try {
      await api(`/api/clients/${client.id}`, { method: "PATCH", body: { status: "ACTIVE", expectedUpdatedAt: client.updatedAt } });
      toast.success("Client approved and now active");
      onOpenChange(false); onApproved();
    } catch (err) { handleFormError(err); mutate(); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Approve {client.name}?</DialogTitle>
          <DialogDescription>Whoa there, hotshot! Once approved, this client goes live and the relevant team members can see it. Let&rsquo;s make sure every department has someone who owns the work first.</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">Could not check departments. <button type="button" className="underline" onClick={() => mutate()}>Retry</button></p> : !data ? <p className="text-sm text-muted-foreground">Checking department ownership…</p> : <>
          {missing.length ? <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" /> Department Ownership Missing!</p>
            <p className="mt-1">Some departments do not have an assigned person. Who will take responsibility for this client&rsquo;s execution and coordinate the team?</p>
          </div> : null}
          {data.items.length ? <ul className="divide-y rounded-lg border text-sm">
            {data.items.map((i) => { const ok = !!i.head && i.head.active; return <li key={i.id} className="flex items-center gap-2 px-3 py-2">
              {ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : <AlertTriangle className="size-4 text-amber-600" />}
              <span><span className="font-medium">{i.department.name}</span> – {ok ? `${i.head!.user.name} assigned` : i.head ? `${i.head.user.name} is inactive` : "person not assigned."}</span>
            </li>; })}
          </ul> : <p className="text-sm text-muted-foreground">No departments were added for this client. You can add them in the Departments tab.</p>}
        </>}
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="outline" disabled={busy} onClick={() => { onOpenChange(false); onAssign(); }}>Review Departments</Button>
          <div className="flex gap-2">
            {missing.length ? <Button variant="secondary" disabled={busy} onClick={() => { onOpenChange(false); onAssign(); }}>Assign person</Button> : null}
            <Button disabled={!data || !!missing.length || busy} onClick={approve}>{busy ? <Spinner /> : null} Yes, approve it</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
