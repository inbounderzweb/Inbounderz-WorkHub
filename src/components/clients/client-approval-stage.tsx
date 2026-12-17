"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, FileClock, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { FormRow } from "@/components/shared/form-row";
import { api } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ClientDTO } from "@/types/dto";

async function setStatus(client: ClientDTO, status: "DRAFT" | "PROSPECT", reason: string, done: string) {
  try {
    await api(`/api/clients/${client.id}`, { method: "PATCH", body: { status, reason, expectedUpdatedAt: client.updatedAt } });
    toast.success(done);
    return true;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "Couldn't update the status");
    return false;
  }
}

/** Header buttons beside Approve: the approver keeps a client as draft; its owner sends it back for approval. */
export function ClientStatusActions({ client, canReview, onChanged }: { client: ClientDTO; canReview: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  if (!client.can?.update) return null;

  async function save(status: "DRAFT" | "PROSPECT", note: string, done: string) {
    setBusy(true);
    const ok = await setStatus(client, status, note, done);
    setBusy(false);
    if (ok) {
      setOpen(false);
      setReason("");
      onChanged();
    }
  }

  if (client.status === "DRAFT") {
    return (
      <Button variant="outline" disabled={busy} onClick={() => void save("PROSPECT", "", "Submitted for approval")}>
        {busy ? <Spinner /> : <Send />} Submit for approval
      </Button>
    );
  }
  if (client.status !== "PROSPECT" || !canReview || !client.can.changeStatus) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><FileClock /> Move to draft</Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Keep {client.name} as draft?</DialogTitle>
            <DialogDescription>It stays unapproved. The Sales Executive is notified with your reason.</DialogDescription>
          </DialogHeader>
          <FormRow label="What is missing or needs to change?" htmlFor="draft-reason" required>
            <Textarea id="draft-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormRow>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button disabled={busy || reason.trim().length < 3} onClick={() => void save("DRAFT", reason.trim(), "Moved to draft")}>
              {busy ? <Spinner /> : null} Move to draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const STEPS = ["Draft", "Waiting for approval", "Approved"];

/** Shows whoever raised the client where it stands. */
export function ClientApprovalStage({ client }: { client: ClientDTO }) {
  if (!["DRAFT", "PROSPECT", "ACTIVE"].includes(client.status)) return null;
  const current = client.status === "DRAFT" ? 0 : client.status === "PROSPECT" ? 1 : 2;
  const approver = client.projectManager?.name ?? "a Project Manager";
  const message =
    client.status === "DRAFT"
      ? `Not approved yet: kept as draft.${client.statusNote ? ` Reason: ${client.statusNote}` : ""}`
      : client.status === "PROSPECT"
        ? `Waiting for ${approver} to approve.`
        : "Approved. Projects can be created for this client.";

  return (
    <section className="rounded-lg bg-card shadow-card px-4 py-3" aria-label="Approval stage">
      <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {STEPS.map((label, i) => {
          const done = i < current || client.status === "ACTIVE";
          return (
            <li key={label} aria-current={i === current ? "step" : undefined} className="flex items-center gap-2">
              <span className={cn("flex size-5 items-center justify-center rounded-full border text-[11px] font-semibold", done ? "border-primary bg-primary text-primary-foreground" : i === current ? "border-primary text-primary" : "text-muted-foreground")}>
                {done ? <Check className="size-3" /> : i + 1}
              </span>
              <span className={i === current ? "font-medium" : "text-muted-foreground"}>{label}</span>
              {i < STEPS.length - 1 ? <span className="h-px w-6 bg-border" /> : null}
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-sm text-muted-foreground">{message}</p>
    </section>
  );
}
