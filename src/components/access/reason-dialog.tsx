"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { FormRow } from "@/components/shared/form-row";

export type AccessChange = {
  title: string;
  /** Label/value rows: who, what, current state, new state. */
  rows: [string, string][];
  confirmLabel: string;
  destructive?: boolean;
  allowExpiry?: boolean;
  /** Resolves true when saved, which closes the dialog. */
  onConfirm: (reason: string, expiresAt: string | null) => Promise<boolean>;
};

/** Every access change is confirmed here with a reason. Mount it only while a change is pending. */
export function ReasonDialog({ change, onClose }: { change: AccessChange; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [expires, setExpires] = useState("");
  const [saving, setSaving] = useState(false);
  const now = new Date();
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    // The chosen day is included: access ends at the end of it, in the administrator's time zone.
    const expiresAt = expires ? new Date(`${expires}T23:59:59`).toISOString() : null;
    const ok = await change.onConfirm(reason.trim(), expiresAt);
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{change.title}</DialogTitle>
          <DialogDescription>Recorded in the audit log. It applies from the next request.</DialogDescription>
        </DialogHeader>
        <form id="access-change" onSubmit={submit} className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
            {change.rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <FormRow label="Reason" htmlFor="access-reason" required>
            <Textarea id="access-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormRow>
          {change.allowExpiry ? (
            <FormRow label="Ends after (optional)" htmlFor="access-expiry" description="Leave blank to keep it until removed. Afterwards the role setting applies again.">
              <Input id="access-expiry" type="date" min={today} value={expires} onChange={(e) => setExpires(e.target.value)} />
            </FormRow>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="access-change" variant={change.destructive ? "destructive" : "default"} disabled={saving || reason.trim().length < 3}>
            {saving ? <Spinner /> : null}
            {change.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
