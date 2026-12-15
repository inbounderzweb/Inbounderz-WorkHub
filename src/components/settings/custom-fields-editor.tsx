"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  CUSTOM_FIELD_TYPES,
  CUSTOM_FIELD_TYPE_LABELS,
  MAX_CUSTOM_FIELDS,
  customFieldsSchema,
  hasOptions,
  newFieldId,
  type CustomFieldDef,
  type CustomFieldType,
} from "@/lib/clients/custom-fields";
import { cn } from "@/lib/utils";

/** A field while it is being edited: options stay as typed text (one per line) until saved. */
export type FieldDraft = Omit<CustomFieldDef, "options"> & { optionsText: string };

export const toFieldDrafts = (fields: readonly CustomFieldDef[] = []): FieldDraft[] => fields.map(({ options, ...f }) => ({ ...f, optionsText: options.join("\n") }));
const optionList = (text: string) => text.split("\n").map((o) => o.trim()).filter(Boolean);

/** Checks the drafts with the same rules as the server. Errors are keyed `<index>.<field>`. */
export function fieldDraftsToDefs(drafts: FieldDraft[]): { ok: true; fields: CustomFieldDef[] } | { ok: false; errors: Record<string, string> } {
  const parsed = customFieldsSchema.safeParse(drafts.map(({ optionsText, ...f }) => ({ ...f, options: optionList(optionsText) })));
  if (parsed.success) return { ok: true, fields: parsed.data };
  const errors: Record<string, string> = {};
  for (const i of parsed.error.issues) errors[i.path.map(String).join(".") || "_"] ??= i.message;
  return { ok: false, errors };
}

/** The inputs of one field: label, type, options (for list types), help text and "required". */
export function FieldDraftInputs({ value, onChange, error, disabled, autoFocus }: { value: FieldDraft; onChange: (patch: Partial<FieldDraft>) => void; error: (key: string) => string | undefined; disabled?: boolean; autoFocus?: boolean }) {
  const f = value;
  const id = `cf-${f.id}`;
  return (
    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,1fr)_200px]">
      <div className="space-y-1">
        <label htmlFor={`${id}-label`} className="sr-only">Field label</label>
        <Input id={`${id}-label`} autoFocus={autoFocus} disabled={disabled} placeholder="Field label, e.g. Number of reels" maxLength={80} aria-invalid={!!error("label")} value={f.label} onChange={(e) => onChange({ label: e.target.value })} />
        {error("label") ? <p className="text-xs text-destructive">{error("label")}</p> : null}
      </div>
      <div>
        <label htmlFor={`${id}-type`} className="sr-only">Field type</label>
        <Select value={f.type} onValueChange={(v) => onChange({ type: v as CustomFieldType })} disabled={disabled}>
          <SelectTrigger id={`${id}-type`} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{CUSTOM_FIELD_TYPES.map((t) => <SelectItem key={t} value={t}>{CUSTOM_FIELD_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      {hasOptions(f.type) ? (
        <div className="space-y-1 sm:col-span-2">
          <label htmlFor={`${id}-options`} className="text-xs font-medium">Options <span className="font-normal text-muted-foreground">(one per line)</span></label>
          <Textarea id={`${id}-options`} rows={3} disabled={disabled} aria-invalid={!!error("options")} placeholder={"Instagram\nFacebook\nLinkedIn"} value={f.optionsText} onChange={(e) => onChange({ optionsText: e.target.value })} />
          {error("options") ? <p className="text-xs text-destructive">{error("options")}</p> : null}
        </div>
      ) : null}
      <div className="space-y-1 sm:col-span-2">
        <label htmlFor={`${id}-help`} className="sr-only">Help text</label>
        <Input id={`${id}-help`} disabled={disabled} maxLength={200} placeholder="Help text shown under the field (optional)" value={f.help} onChange={(e) => onChange({ help: e.target.value })} />
        {error("help") ? <p className="text-xs text-destructive">{error("help")}</p> : null}
      </div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <Switch disabled={disabled} checked={f.required} onCheckedChange={(v) => onChange({ required: v })} />
        Required
        <span className="text-xs text-muted-foreground">from &ldquo;Requirement collected&rdquo; onwards</span>
      </label>
    </div>
  );
}

export const emptyFieldDraft = (): FieldDraft => ({ id: newFieldId(), label: "", type: "text", optionsText: "", required: false, help: "" });

/**
 * The extra fields Sales fills in for a service. Each appears under the service on the client's requirements,
 * after the standard fields. Errors are keyed `<index>.<field>` (server errors arrive as `fields.<index>.<field>`).
 */
export function CustomFieldsEditor({ value, onChange, errors = {}, disabled }: { value: FieldDraft[]; onChange: (v: FieldDraft[]) => void; errors?: Record<string, string>; disabled?: boolean }) {
  const set = (i: number, patch: Partial<FieldDraft>) => onChange(value.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...value];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const err = (i: number, key: string) => errors[`${i}.${key}`] ?? errors[`fields.${i}.${key}`];

  return (
    <div className="space-y-2.5">
      {value.length ? (
        <ol className="space-y-2.5">
          {value.map((f, i) => (
            <li key={f.id} className={cn("rounded-2xl border bg-background/60 p-3", Object.keys(errors).some((k) => k.startsWith(`${i}.`) || k.startsWith(`fields.${i}.`)) && "border-destructive/50")}>
              <div className="flex items-start gap-2">
                <span className="mt-2 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium tabular">{i + 1}</span>
                <FieldDraftInputs value={f} onChange={(patch) => set(i, patch)} error={(k) => err(i, k)} disabled={disabled} />
                <div className="flex shrink-0 flex-col gap-0.5">
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${f.label || `field ${i + 1}`} up`} disabled={disabled || i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${f.label || `field ${i + 1}`} down`} disabled={disabled || i === value.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button type="button" size="icon-sm" variant="ghost" className="text-destructive" aria-label={`Delete ${f.label || `field ${i + 1}`}`} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 /></Button>
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-2xl border border-dashed p-4 text-center text-sm text-muted-foreground">No custom fields. Sales sees only the standard fields for this service.</p>
      )}
      <Button type="button" variant="outline" size="sm" disabled={disabled || value.length >= MAX_CUSTOM_FIELDS} onClick={() => onChange([...value, emptyFieldDraft()])}><Plus /> Add field</Button>
    </div>
  );
}
