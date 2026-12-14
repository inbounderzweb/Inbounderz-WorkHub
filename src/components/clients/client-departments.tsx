"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus, Trash2, Users } from "lucide-react";
import { Panel } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorState } from "@/components/shared/states";
import { FormRow } from "@/components/shared/form-row";
import { useDepartmentOptions, useEmployeeOptions } from "@/hooks/use-options";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import { cn } from "@/lib/utils";
import type { ClientDepartmentsDTO, ClientDTO } from "@/types/dto";

type Row = { department: string; requirements: string; head: string | null };
const HEAD_ROLES = ["DEPARTMENT_HEAD", "TEAM_LEADER"];

function HeadPicker({ departmentId, value, onChange, disabled }: { departmentId: string; value: string | null; onChange: (id: string | null) => void; disabled: boolean }) {
  const { data, isLoading } = useEmployeeOptions({ department: departmentId, status: "ACTIVE" });
  const people = (data ?? []).filter((p) => p.role && HEAD_ROLES.includes(p.role));
  return (
    <Select value={value ?? ""} onValueChange={(v) => onChange(v || null)} disabled={disabled || isLoading}>
      <SelectTrigger aria-label="Responsible person" className="w-full"><SelectValue placeholder={isLoading ? "Loading…" : people.length ? "Choose a Department Head" : "No Department Head in this department"} /></SelectTrigger>
      <SelectContent>{people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name} · {p.employeeId}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** Departments this client's work needs, with the person who owns each. The Project Manager assigns the person. */
export function ClientDepartments({ client, onSaved }: { client: ClientDTO; onSaved: () => void }) {
  const { data, error, mutate } = useSWR<ClientDepartmentsDTO>(`/api/clients/${client.id}/departments`, fetcher, { revalidateOnFocus: false });
  const { data: options } = useDepartmentOptions();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  if (error) return <ErrorState message={error.message} onRetry={() => mutate()} />;
  if (!data) return <p className="p-4 text-sm">Loading departments…</p>;
  const current: Row[] = rows ?? data.items.map((i) => ({ department: i.department.id, requirements: i.requirements, head: i.head?.user.id ?? null }));
  const dirty = rows !== null;
  const nameOf = (id: string) => options?.find((d) => d.id === id)?.name ?? data.items.find((i) => i.department.id === id)?.department.name ?? "Department";
  const storedHead = (id: string) => data.items.find((i) => i.department.id === id)?.head;
  const edit = (id: string, patch: Partial<Row>) => setRows(current.map((r) => (r.department === id ? { ...r, ...patch } : r)));
  // Removing a department that already has details or a person asks first; an empty one goes straight away.
  const requestToggle = (id: string) => {
    const row = current.find((r) => r.department === id);
    if (row && (row.requirements.trim() || row.head)) setRemoving(id);
    else toggle(id);
  };
  const toggle = (id: string) => setRows(current.some((r) => r.department === id) ? current.filter((r) => r.department !== id) : [...current, { department: id, requirements: "", head: null }]);

  async function save() {
    setBusy(true); setErrors({});
    try {
      await api(`/api/clients/${client.id}/departments`, { method: "PUT", body: { departments: current } });
      toast.success("Departments saved");
      await mutate(); setRows(null); onSaved();
    } catch (err) { handleFormError(err); if (err instanceof ApiClientError) setErrors(err.fieldErrors ?? {}); }
    finally { setBusy(false); }
  }

  return <Panel title="Departments & responsible people" description="Add the departments this client's work needs. The Project Manager assigns the person who owns each one before the client is approved.">
    <div className="space-y-4 p-4">
      {errors.departments ? <p role="alert" className="text-sm text-destructive">{errors.departments}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {(options ?? []).filter((d) => d.status === "ACTIVE").map((d) => {
          const added = current.some((r) => r.department === d.id);
          return <button key={d.id} type="button" disabled={!data.can.edit || busy} onClick={() => requestToggle(d.id)} className={cn("flex items-center justify-between rounded-xl border p-3 text-left text-sm transition", added ? "border-emerald-300 bg-emerald-50/60" : "hover:bg-muted/40", !data.can.edit && "opacity-60")}>
            <span><span className="flex items-center gap-2 font-medium"><span className="size-2 rounded-full" style={{ backgroundColor: d.color }} />{d.name}</span><span className="text-xs text-muted-foreground">{added ? "Added · click to remove" : "Add"}</span></span>
            {added ? <Trash2 className="size-4 text-muted-foreground" /> : <Plus className="size-4 text-muted-foreground" />}
          </button>;
        })}
      </div>
      {current.map((r, i) => {
        const stored = storedHead(r.department);
        return <section key={r.department} id={`client-dept-${r.department}`} className="space-y-3 rounded-xl border p-4">
          <p className="flex items-center gap-2 font-medium"><Users className="size-4" />{nameOf(r.department)}</p>
          <FormRow label="What does this department need to do?" htmlFor={`cd-req-${i}`} error={errors[`departments.${i}.requirements`]}><Textarea id={`cd-req-${i}`} rows={2} value={r.requirements} disabled={!data.can.edit || busy} onChange={(e) => edit(r.department, { requirements: e.target.value })} /></FormRow>
          <FormRow label="Responsible person (Department Head)" htmlFor={`cd-head-${i}`} error={errors[`departments.${i}.head`]} description={data.can.assignHead ? undefined : "Only the Project Manager assigns this person."}>
            {data.can.assignHead ? <HeadPicker departmentId={r.department} value={r.head} onChange={(head) => edit(r.department, { head })} disabled={busy} /> : <p id={`cd-head-${i}`} className={cn("text-sm", !stored && "text-amber-700")}>{stored ? `${stored.user.name}${stored.active ? "" : " (inactive)"}` : "Not assigned yet"}</p>}
          </FormRow>
        </section>;
      })}
      {!current.length ? <p className="text-sm text-muted-foreground">No departments added yet.</p> : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing ? nameOf(removing) : "department"}?`}
        description="This department already has details or a responsible person. Removing it discards them once you save. Do you want to delete it?"
        confirmLabel="Yes, remove it"
        destructive
        onConfirm={() => { if (removing) toggle(removing); setRemoving(null); }}
      />
      {data.can.edit ? <Button disabled={busy || !dirty} onClick={save}>{busy ? <Spinner /> : null} Save departments</Button> : null}
    </div>
  </Panel>;
}
