"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Panel } from "@/components/dashboard/panel";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormRow } from "@/components/shared/form-row";
import { TableSkeleton } from "@/components/shared/skeletons";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useDepartmentOptions } from "@/hooks/use-options";
import { MAX_SERVICE_NAME } from "@/lib/constants";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ServiceTypeDTO } from "@/types/service-type";
import { CustomFieldsEditor, fieldDraftsToDefs, toFieldDrafts, type FieldDraft } from "./custom-fields-editor";

const KEY = "/api/service-types?all=1";

/**
 * The services the company offers. Each one lists the departments that deliver it and a default checklist:
 * when a client approves the service, and when its project starts, only those departments are told, with the checklist.
 */
export function ServiceTypesPanel() {
  const { data, error, isLoading, mutate } = useSWR<ServiceTypeDTO[]>(KEY, fetcher);
  const [editing, setEditing] = useState<ServiceTypeDTO | "new" | null>(null);
  const [deleting, setDeleting] = useState<ServiceTypeDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const noDepartments = (data ?? []).filter((s) => s.isActive && !s.departments.length);

  async function remove(s: ServiceTypeDTO) {
    setBusy(true);
    try { await api(`/api/service-types/${s.id}`, { method: "DELETE" }); toast.success(`${s.name} is no longer offered`); await mutate(); }
    catch (err) { toast.error(err instanceof ApiClientError ? err.message : "Couldn't delete the service"); }
    finally { setBusy(false); setDeleting(null); }
  }
  async function restore(s: ServiceTypeDTO) {
    setBusy(true);
    try { await api(`/api/service-types/${s.id}`, { method: "PATCH", body: { isActive: true } }); toast.success(`${s.name} restored`); await mutate(); }
    catch (err) { toast.error(err instanceof ApiClientError ? err.message : "Couldn't restore the service"); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      {noDepartments.length ? (
        <p className="rounded-lg border border-amber-300/60 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {noDepartments.map((s) => s.name).join(", ")} {noDepartments.length === 1 ? "has" : "have"} no delivering department, so no department is told when a client approves {noDepartments.length === 1 ? "it" : "them"}.
        </p>
      ) : null}
      <Panel
        title="Service types"
        description="Services offered on client requirements. Only the departments listed for a service receive its notifications and checklist. Custom fields appear under the service when Sales adds it to a client."
        action={<Button size="sm" onClick={() => setEditing("new")}><Plus /> Add service</Button>}
      >
        {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : isLoading ? <TableSkeleton rows={6} cols={5} /> : !data?.length ? <EmptyState title="No services yet" className="py-10" /> : (
          <Table>
            <TableHeader><TableRow><TableHead>Service</TableHead><TableHead>Delivered by</TableHead><TableHead>Default checklist</TableHead><TableHead>Requirement fields</TableHead><TableHead className="text-right">In use</TableHead><TableHead className="w-48" /></TableRow></TableHeader>
            <TableBody>{data.map((s) => (
              <TableRow key={s.id} className={cn(!s.isActive && "opacity-60")}>
                <TableCell className="align-top">
                  <span className="font-medium">{s.name}</span>
                  <span className="mt-1 flex gap-1">{s.isDefault ? <Badge variant="secondary">Default</Badge> : <Badge variant="outline">Added</Badge>}{!s.isActive ? <Badge variant="outline" className="border-red-300 text-red-700 dark:text-red-300">Deleted</Badge> : null}</span>
                </TableCell>
                <TableCell className="align-top">
                  {s.departments.length ? <span className="flex flex-wrap gap-1">{s.departments.map((d) => <span key={d.id} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs"><span className="size-1.5 rounded-full" style={{ background: d.color }} />{d.name}</span>)}</span> : <span className="text-xs text-amber-700 dark:text-amber-300">No department</span>}
                </TableCell>
                <TableCell className="max-w-80 align-top text-xs text-muted-foreground">{s.checklist.length ? <ol className="list-decimal space-y-0.5 pl-4">{s.checklist.slice(0, 4).map((c) => <li key={c}>{c}</li>)}{s.checklist.length > 4 ? <li className="list-none">+{s.checklist.length - 4} more</li> : null}</ol> : "—"}</TableCell>
                <TableCell className="max-w-64 align-top text-xs">
                  {s.fields.length ? (
                    <span className="flex flex-wrap gap-1">
                      {s.fields.slice(0, 5).map((f) => <span key={f.id} className="rounded-full border px-2 py-0.5">{f.label}{f.required ? <span className="text-destructive"> *</span> : null}</span>)}
                      {s.fields.length > 5 ? <span className="px-1 py-0.5 text-muted-foreground">+{s.fields.length - 5} more</span> : null}
                    </span>
                  ) : <span className="text-muted-foreground">Standard only</span>}
                </TableCell>
                <TableCell className="text-right align-top tabular">{s.usage ?? 0}</TableCell>
                <TableCell className="text-right align-top">
                  {s.isActive ? (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => setEditing(s)}><Pencil /> Edit</Button>
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeleting(s)}><Trash2 /> Delete</Button>
                    </>
                  ) : <Button variant="outline" size="sm" disabled={busy} onClick={() => restore(s)}><RotateCcw /> Restore</Button>}
                </TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      </Panel>
      {editing ? <ServiceDialog service={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void mutate(); }} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "service"}?`}
        description={`It will no longer be offered for new requirements.${deleting?.usage ? ` The ${deleting.usage} requirement${deleting.usage === 1 ? "" : "s"} that already use it keep it.` : ""} You can restore it later.`}
        confirmLabel="Delete service"
        destructive
        onConfirm={() => { if (deleting) void remove(deleting); }}
      />
    </div>
  );
}

/** Add a service, or change which departments deliver it, its checklist and its requirement fields. Also used in the client requirements editor. */
export function ServiceDialog({ service, onClose, onSaved }: { service: ServiceTypeDTO | null; onClose: () => void; onSaved: () => void }) {
  const { data: departments } = useDepartmentOptions();
  const [name, setName] = useState(service?.name ?? "");
  const [picked, setPicked] = useState<string[]>(service?.departments.map((d) => d.id) ?? []);
  const [checklist, setChecklist] = useState((service?.checklist ?? []).join("\n"));
  const [fields, setFields] = useState<FieldDraft[]>(() => toFieldDrafts(service?.fields));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));

  async function save() {
    const items = checklist.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!service && name.trim().length < 2) { setErrors({ name: "Enter at least 2 characters" }); return; }
    const defs = fieldDraftsToDefs(fields);
    if (!defs.ok) { setFieldErrors(defs.errors); toast.error("Some requirement fields need attention"); return; }
    setBusy(true); setErrors({}); setFieldErrors({});
    try {
      const body = { departments: picked, checklist: items, fields: defs.fields };
      if (service) await api(`/api/service-types/${service.id}`, { method: "PATCH", body });
      else await api("/api/service-types", { method: "POST", body: { name: name.trim(), ...body } });
      toast.success(service ? `${service.name} updated` : "Service added");
      onSaved();
    } catch (err) {
      if (err instanceof ApiClientError) { setErrors(err.fieldErrors ?? {}); setFieldErrors(err.fieldErrors ?? {}); toast.error(err.message); } else toast.error("Couldn't save the service");
    } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{service ? `Edit ${service.name}` : "Add a service"}</DialogTitle>
          <DialogDescription>Only the departments you tick receive this service&apos;s notifications and checklist.{service ? " The name can't change, because requirements already carry it." : ""}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!service ? (
            <FormRow label="Service name" htmlFor="st-name" required error={errors.name}>
              <Input id="st-name" autoFocus maxLength={MAX_SERVICE_NAME} placeholder="e.g. Email Marketing" value={name} onChange={(e) => setName(e.target.value)} />
            </FormRow>
          ) : null}
          <FormRow label="Delivered by" htmlFor="st-depts" error={errors.departments} description="The departments that do this work.">
            <div id="st-depts" className="grid gap-2 sm:grid-cols-2">
              {(departments ?? []).filter((d) => d.status === "ACTIVE" || picked.includes(d.id)).map((d) => (
                <label key={d.id} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-sm", picked.includes(d.id) && "border-primary/60 bg-primary/5")}>
                  <Checkbox checked={picked.includes(d.id)} onCheckedChange={(v) => toggle(d.id, v === true)} />
                  <span className="size-2 rounded-full" style={{ background: d.color }} />{d.name}
                </label>
              ))}
            </div>
          </FormRow>
          <FormRow label="Default checklist (one item per line)" htmlFor="st-checklist" error={errors.checklist} description="Sent to those departments with the notification.">
            <Textarea id="st-checklist" rows={6} value={checklist} onChange={(e) => setChecklist(e.target.value)} placeholder={"Brief confirmed\nFirst draft\nClient approval\nDelivery"} />
          </FormRow>
          <section aria-labelledby="st-fields" className="space-y-2 border-t pt-4">
            <div>
              <h3 id="st-fields" className="text-sm font-medium">Requirement fields</h3>
              <p className="text-xs text-muted-foreground">
                Extra fields Sales fills in when they add this service to a client, shown after the standard fields.
                Renaming a field keeps what was already recorded; deleting one hides it but keeps old answers.
              </p>
            </div>
            {fieldErrors.fields ? <p className="text-xs text-destructive">{fieldErrors.fields}</p> : null}
            <CustomFieldsEditor value={fields} onChange={setFields} errors={fieldErrors} disabled={busy} />
          </section>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={save}>{busy ? <Spinner /> : null} {service ? "Save changes" : "Add service"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
