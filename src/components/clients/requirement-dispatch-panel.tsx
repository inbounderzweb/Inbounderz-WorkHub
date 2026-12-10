"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus, Send, Trash2 } from "lucide-react";
import { Panel } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { FormRow } from "@/components/shared/form-row";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { useDepartmentOptions, useEmployeeOptions } from "@/hooks/use-options";
import { TASK_PRIORITIES, humanize, serviceLabel } from "@/lib/constants";
import { formatDay } from "@/lib/dates";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import { dispatchRequirementSchema } from "@/lib/validations/requirement-dispatch";
import type { RequirementDispatchDTO, RequirementDTO } from "@/types/dto";

type Item = { department: string; assignees: string[]; work: string; checklist: string; startDate: string; deadline: string; priority: string; instructions: string };
const blank = (): Item => ({ department: "", assignees: [], work: "", checklist: "", startDate: "", deadline: "", priority: "MEDIUM", instructions: "" });

/** People of the chosen department. Nobody picked means the department head receives the task. */
function AssigneePicker({ id, department, value, onChange, disabled, error }: { id: string; department: string; value: string[]; onChange: (ids: string[]) => void; disabled: boolean; error?: string }) {
  const { data, isLoading } = useEmployeeOptions({ department, status: "ACTIVE" }, !!department);
  return (
    <FormRow label="Assign to (optional)" htmlFor={id} error={error} description="Pick one or more people. Leave empty to send it to the Department Head." className="sm:col-span-2">
      <EmployeePicker id={id} multiple options={data} loading={isLoading} value={value} disabled={disabled || !department} onChange={onChange} emptyText={department ? "No active people in this department." : "Choose a department first."} />
    </FormRow>
  );
}

/**
 * The Project Manager sends each service requirement to a department as a task, with a checklist and timeline.
 * The department head then decides how to run it and can raise tickets from the task.
 */
export function RequirementDispatchPanel({ clientId, requirements }: { clientId: string; requirements: RequirementDTO[] }) {
  const { data, error, mutate } = useSWR<{ items: RequirementDispatchDTO[]; canSend: boolean }>(`/api/clients/${clientId}/dispatches`, fetcher);
  const { data: departments } = useDepartmentOptions();
  const [target, setTarget] = useState<RequirementDTO | null>(null);
  const [items, setItems] = useState<Item[]>([blank()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const sentTo = (id: string) => (data?.items ?? []).filter((i) => i.requirementId === id);
  // While sending is switched off (lib/features.ts) this panel only shows what was already sent, if anything.
  const rows = requirements.filter((r) => r.status !== "NOT_PROCEEDING" && (data?.canSend || sentTo(r.id).length));
  if (!rows.length) return null;

  const patch = (n: number, p: Partial<Item>) => setItems((cur) => cur.map((it, i) => (i === n ? { ...it, ...p } : it)));

  async function send() {
    if (!target) return;
    const body = { items: items.map((it) => ({ ...it, checklist: it.checklist.split("\n").map((l) => l.trim()).filter(Boolean) })) };
    const parsed = dispatchRequirementSchema.safeParse(body);
    if (!parsed.success) { setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]))); return; }
    setBusy(true); setErrors({});
    try {
      await api(`/api/clients/${clientId}/requirements/${target.id}/dispatch`, { method: "POST", body: parsed.data });
      toast.success(parsed.data.items.length === 1 ? "Sent to the department as a task" : `Sent to ${parsed.data.items.length} departments as tasks`);
      setTarget(null); setItems([blank()]); await mutate();
    } catch (err) { handleFormError(err); if (err instanceof ApiClientError) setErrors(err.fieldErrors ?? {}); }
    finally { setBusy(false); }
  }

  return <Panel title={data?.canSend ? "Send services to departments" : "Services sent to departments"} description={data?.canSend ? "Pick the department, write the checklist and set the timeline. The department head gets it as a task, decides how to run it and can raise tickets from it." : "Sent earlier as tasks. Each service's related departments now get its checklist automatically."}>
    {error ? <p role="alert" className="p-4 text-sm text-destructive">Could not load. <button type="button" className="underline" onClick={() => mutate()}>Retry</button></p> : <ul className="divide-y">
      {rows.map((r) => {
        const done = sentTo(r.id);
        return <li key={r.id} className="space-y-2 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium">{serviceLabel(r.serviceType)}</p>
              <p className="text-xs text-muted-foreground">{r.summary}</p>
            </div>
            {data?.canSend ? <Button size="sm" variant={done.length ? "outline" : "default"} onClick={() => { setErrors({}); setItems([blank()]); setTarget(r); }}><Send /> {done.length ? "Send to more departments" : "Send to departments"}</Button> : null}
          </div>
          {done.length ? <ul className="space-y-1.5">{done.map((d) => <li key={d.department.id} className="rounded-lg border bg-muted/30 px-3 py-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium"><span className="size-2 rounded-full" style={{ backgroundColor: d.department.color }} />{d.department.name}</span>
            {d.work ? <p className="mt-0.5 text-sm">{d.work}</p> : null}
            <p className="text-muted-foreground">{d.assignees.length ? `Assigned to ${d.assignees.map((a) => a.name).join(", ")}` : "With the Department Head"}</p>
            <p className="text-muted-foreground">{formatDay(d.startDate)} → {formatDay(d.deadline)} · {d.checklist.length} checklist item(s){d.task ? <> · <Link className="underline" href={`/tasks/${d.task.id}`}>{d.task.taskNumber}</Link> · {humanize(d.task.status)}</> : null}</p>
          </li>)}</ul> : null}
        </li>;
      })}
    </ul>}

    <Dialog open={!!target} onOpenChange={(o) => !o && !busy && setTarget(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Send {target ? serviceLabel(target.serviceType) : ""} to departments</DialogTitle>
          <DialogDescription>Add every department that has a part in this service and say what each must deliver. Each one gets its own task for its head.</DialogDescription>
        </DialogHeader>
        {errors.items ? <p role="alert" className="text-sm text-destructive">{errors.items}</p> : null}
        <div className="space-y-4">
          {items.map((it, n) => {
            const taken = new Set([...(target ? sentTo(target.id) : []).map((d) => d.department.id), ...items.filter((_, i) => i !== n).map((x) => x.department)]);
            const err = (f: string) => errors[`items.${n}.${f}`];
            return <section key={n} className="space-y-3 rounded-xl border p-4">
              <div className="flex items-center justify-between"><p className="text-sm font-medium">Department {n + 1}</p>{items.length > 1 ? <Button type="button" size="icon" variant="ghost" aria-label="Remove department" disabled={busy} onClick={() => setItems((cur) => cur.filter((_, i) => i !== n))}><Trash2 /></Button> : null}</div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormRow label="Department" htmlFor={`dp-dept-${n}`} required error={err("department")} className="sm:col-span-2">
                  <Select value={it.department} onValueChange={(department) => patch(n, { department, assignees: [] })}>
                    <SelectTrigger id={`dp-dept-${n}`} className="w-full"><SelectValue placeholder="Choose a department" /></SelectTrigger>
                    <SelectContent>{(departments ?? []).filter((d) => d.status === "ACTIVE" && !taken.has(d.id)).map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
                  </Select>
                </FormRow>
                <AssigneePicker id={`dp-people-${n}`} department={it.department} value={it.assignees} onChange={(assignees) => patch(n, { assignees })} disabled={busy} error={err("assignees")} />
                <FormRow label="What must this department deliver?" htmlFor={`dp-work-${n}`} required error={err("work")} className="sm:col-span-2"><Input id={`dp-work-${n}`} placeholder="e.g. 10 videos, or 3 website pages" value={it.work} disabled={busy} onChange={(e) => patch(n, { work: e.target.value })} /></FormRow>
                <FormRow label="Checklist (one item per line)" htmlFor={`dp-check-${n}`} required error={err("checklist")} className="sm:col-span-2"><Textarea id={`dp-check-${n}`} rows={3} placeholder={"Write the script\nShoot the videos\nEdit and deliver"} value={it.checklist} disabled={busy} onChange={(e) => patch(n, { checklist: e.target.value })} /></FormRow>
                <FormRow label="Start date" htmlFor={`dp-start-${n}`} required error={err("startDate")}><Input id={`dp-start-${n}`} type="date" value={it.startDate} disabled={busy} onChange={(e) => patch(n, { startDate: e.target.value })} /></FormRow>
                <FormRow label="Deadline" htmlFor={`dp-deadline-${n}`} required error={err("deadline")}><Input id={`dp-deadline-${n}`} type="date" value={it.deadline} disabled={busy} onChange={(e) => patch(n, { deadline: e.target.value })} /></FormRow>
                <FormRow label="Priority" htmlFor={`dp-priority-${n}`}><Select value={it.priority} onValueChange={(priority) => patch(n, { priority })}><SelectTrigger id={`dp-priority-${n}`} className="w-full"><SelectValue /></SelectTrigger><SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{humanize(p)}</SelectItem>)}</SelectContent></Select></FormRow>
                <FormRow label="Instructions (optional)" htmlFor={`dp-instr-${n}`}><Input id={`dp-instr-${n}`} value={it.instructions} disabled={busy} onChange={(e) => patch(n, { instructions: e.target.value })} /></FormRow>
              </div>
            </section>;
          })}
          {items.length < 10 ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setItems((cur) => [...cur, blank()])}><Plus /> Add another department</Button> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setTarget(null)}>Cancel</Button>
          <Button disabled={busy} onClick={send}>{busy ? <Spinner /> : null} Send {items.length > 1 ? `to ${items.length} departments` : "as task"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Panel>;
}
