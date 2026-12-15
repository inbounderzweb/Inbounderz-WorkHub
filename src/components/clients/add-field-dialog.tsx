"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { emptyFieldDraft, fieldDraftsToDefs, FieldDraftInputs, type FieldDraft } from "@/components/settings/custom-fields-editor";
import type { CustomFieldDef } from "@/lib/clients/custom-fields";
import { api, ApiClientError } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ServiceTypeDTO } from "@/types/service-type";

type Scope = "client" | "service";

/**
 * Adds a field to one selected service on the client form.
 *  - "This client only" (anyone who can edit the requirement): stored on this requirement.
 *  - "Every client" (Super Admin): saved to the service in Settings → Service types, so it appears for everyone.
 */
export function AddFieldDialog({ service, serviceName, existing, canSaveToService, onAddToClient, onClose }: {
  /** The service's settings row; needed to save the field to the service. */
  service?: ServiceTypeDTO;
  serviceName: string;
  /** Every field the requirement already shows (service fields and ones added for this client). */
  existing: readonly CustomFieldDef[];
  canSaveToService: boolean;
  onAddToClient: (field: CustomFieldDef) => void;
  onClose: () => void;
}) {
  const { mutate } = useSWRConfig();
  const [draft, setDraft] = useState<FieldDraft>(emptyFieldDraft);
  const [scope, setScope] = useState<Scope>("client");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const toService = canSaveToService && !!service && scope === "service";

  async function save() {
    const parsed = fieldDraftsToDefs([draft]);
    if (!parsed.ok) { setErrors(parsed.errors); return; }
    const [field] = parsed.fields;
    if (existing.some((f) => f.label.toLowerCase() === field.label.toLowerCase())) { setErrors({ "0.label": `${serviceName} already has a field called "${field.label}"` }); return; }
    if (!toService) { onAddToClient(field); onClose(); return; }
    setBusy(true);
    try {
      await api(`/api/service-types/${service!.id}`, { method: "PATCH", body: { fields: [...service!.fields, field] } });
      await Promise.all([mutate("/api/service-types"), mutate("/api/service-types?all=1")]);
      toast.success(`"${field.label}" added to ${serviceName} for every client`);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't add the field");
    } finally { setBusy(false); }
  }

  const choice = (value: Scope, title: string, text: string) => (
    <button
      type="button" role="radio" aria-checked={scope === value} disabled={busy} onClick={() => setScope(value)}
      className={cn("flex-1 rounded-2xl border p-3 text-left text-sm transition-colors", scope === value ? "border-primary/60 bg-primary/5" : "hover:bg-muted/60")}
    >
      <span className="flex items-center gap-2 font-medium">
        <span className={cn("grid size-4 place-items-center rounded-full border", scope === value && "border-primary")}>{scope === value ? <span className="size-2 rounded-full bg-primary" /> : null}</span>
        {title}
      </span>
      <span className="mt-1 block pl-6 text-xs text-muted-foreground">{text}</span>
    </button>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a field to {serviceName}</DialogTitle>
          <DialogDescription>The field appears with the other {serviceName} requirements, ready to fill in.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <FieldDraftInputs value={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} error={(k) => errors[`0.${k}`]} disabled={busy} autoFocus />
          {canSaveToService && service ? (
            <div role="radiogroup" aria-label="Where to add the field" className="flex flex-col gap-2 sm:flex-row">
              {choice("client", "This client only", "Only this client's requirement gets the field.")}
              {choice("service", "Every client", `Saved to ${serviceName} in Settings → Service types.`)}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">The field is added to this client&apos;s requirement only.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={save}>{busy ? <Spinner /> : null} Add field</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
