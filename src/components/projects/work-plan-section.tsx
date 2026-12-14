"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { FormRow } from "@/components/shared/form-row";
import { useEmployeeOptions } from "@/hooks/use-options";
import { MIN_REJECTION_REASON, TASK_PRIORITIES, WORK_PLAN_STATUS_LABELS, humanize } from "@/lib/constants";
import { formatDay } from "@/lib/dates";
import { api, ApiClientError } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import { departmentActionSchema, workPlanInputSchema } from "@/lib/validations/handover";
import { cn } from "@/lib/utils";
import type { ProjectDepartmentDTO, WorkPlanDTO } from "@/types/dto";

type Draft = { title: string; description: string; priority: string; startDate: string; endDate: string; instructions: string; checklist: string; deliverables: { type: string; quantity: string; specifications: string }[] };
const fromPlan = (p: WorkPlanDTO | null, fallbackTitle: string): Draft => ({
  title: p?.title ?? fallbackTitle, description: p?.description ?? "", priority: p?.priority ?? "MEDIUM", startDate: p?.startDate?.slice(0, 10) ?? "", endDate: p?.endDate?.slice(0, 10) ?? "",
  instructions: p?.instructions ?? "", checklist: (p?.checklist ?? []).join("\n"),
  deliverables: p?.deliverables.length ? p.deliverables.map((d) => ({ type: d.type, quantity: String(d.quantity), specifications: d.specifications })) : [{ type: "", quantity: "1", specifications: "" }],
});
const toInput = (d: Draft) => ({ ...d, checklist: d.checklist.split("\n").map((l) => l.trim()).filter(Boolean) });
const lines = (v: string) => v.split("\n").map((l) => l.trim()).filter(Boolean);

const STATUS_STYLE: Record<string, string> = {
  DRAFT: "border-slate-200 bg-slate-50 text-slate-700", PENDING_PM_APPROVAL: "border-amber-200 bg-amber-50 text-amber-800", APPROVED: "border-sky-200 bg-sky-50 text-sky-700",
  IN_PROGRESS: "border-violet-200 bg-violet-50 text-violet-700", PARTIALLY_COMPLETED: "border-orange-200 bg-orange-50 text-orange-700", COMPLETED: "border-emerald-200 bg-emerald-50 text-emerald-700",
};

/** The department's work plan: the head writes it, the Project Manager approves and distributes it, everyone else reads it. */
export function WorkPlanSection({ projectId, row, onChanged }: { projectId: string; row: ProjectDepartmentDTO; onChanged: () => void }) {
  const plan = row.workPlan;
  const [dialog, setDialog] = useState<"edit" | "approve" | "reject" | "distribute" | null>(null);
  const [draft, setDraft] = useState<Draft>(fromPlan(plan, ""));
  const [note, setNote] = useState("");
  const [delegate, setDelegate] = useState(false);
  const [assign, setAssign] = useState<Record<string, { assignee: string | null; deadline: string; checklist: string }>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const { data: people, isLoading: peopleLoading } = useEmployeeOptions({ department: row.department.id, status: "ACTIVE" }, dialog === "distribute");

  async function send(input: unknown, done: string) {
    const parsed = departmentActionSchema.safeParse(input);
    if (!parsed.success) { setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.filter((k) => k !== "plan").join("."), i.message]))); toast.error("Review the highlighted fields"); return false; }
    setBusy(true); setErrors({});
    try {
      await api(`/api/projects/${projectId}/departments/${row.id}`, { method: "POST", body: parsed.data });
      toast.success(done); setDialog(null); onChanged(); return true;
    } catch (err) { handleFormError(err); if (err instanceof ApiClientError) setErrors(err.fieldErrors ?? {}); return false; }
    finally { setBusy(false); }
  }

  const open = (kind: "edit" | "approve" | "reject" | "distribute") => {
    setErrors({}); setNote(""); setDelegate(false);
    if (kind === "edit" || kind === "approve") setDraft(fromPlan(plan, `${row.department.name} work plan`));
    if (kind === "distribute") setAssign(Object.fromEntries((plan?.deliverables ?? []).filter((d) => !d.task).map((d) => [d.id, { assignee: null, deadline: plan?.endDate?.slice(0, 10) ?? "", checklist: "" }])));
    setDialog(kind);
  };

  const c = row.can;
  if (!plan && !c.planEdit) return null;
  const pending = plan?.deliverables.filter((d) => !d.task) ?? [];

  const form = <div className="grid gap-3 sm:grid-cols-2">
    <FormRow label="Work title" htmlFor="wp-title" required error={errors.title} className="sm:col-span-2"><Input id="wp-title" value={draft.title} disabled={busy} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></FormRow>
    <FormRow label="Short description" htmlFor="wp-desc" error={errors.description} className="sm:col-span-2"><Textarea id="wp-desc" rows={2} value={draft.description} disabled={busy} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></FormRow>
    <FormRow label="Priority" htmlFor="wp-priority"><Select value={draft.priority} onValueChange={(priority) => setDraft({ ...draft, priority })}><SelectTrigger id="wp-priority" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{humanize(p)}</SelectItem>)}</SelectContent></Select></FormRow>
    <div className="grid grid-cols-2 gap-3">
      <FormRow label="Proposed start" htmlFor="wp-start" error={errors.startDate}><Input id="wp-start" type="date" value={draft.startDate} disabled={busy} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} /></FormRow>
      <FormRow label="Expected completion" htmlFor="wp-end" error={errors.endDate}><Input id="wp-end" type="date" value={draft.endDate} disabled={busy} onChange={(e) => setDraft({ ...draft, endDate: e.target.value })} /></FormRow>
    </div>
    <div className="space-y-2 sm:col-span-2">
      <p className="text-sm font-medium">Required deliverables</p>
      {errors.deliverables ? <p role="alert" className="text-sm text-destructive">{errors.deliverables}</p> : null}
      {draft.deliverables.map((d, i) => {
        const up = (patch: Partial<typeof d>) => setDraft({ ...draft, deliverables: draft.deliverables.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
        return <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_6rem_1fr_auto]">
          <FormRow label="Type" htmlFor={`wp-d-${i}`} error={errors[`deliverables.${i}.type`]}><Input id={`wp-d-${i}`} placeholder="Poster, Video, Reel…" value={d.type} disabled={busy} onChange={(e) => up({ type: e.target.value })} /></FormRow>
          <FormRow label="Number" htmlFor={`wp-q-${i}`} error={errors[`deliverables.${i}.quantity`]}><Input id={`wp-q-${i}`} type="number" min={1} value={d.quantity} disabled={busy} onChange={(e) => up({ quantity: e.target.value })} /></FormRow>
          <FormRow label="Specifications" htmlFor={`wp-s-${i}`}><Input id={`wp-s-${i}`} value={d.specifications} disabled={busy} onChange={(e) => up({ specifications: e.target.value })} /></FormRow>
          <Button type="button" variant="ghost" size="icon" className="self-end" aria-label="Remove deliverable" disabled={busy || draft.deliverables.length === 1} onClick={() => setDraft({ ...draft, deliverables: draft.deliverables.filter((_, j) => j !== i) })}><Trash2 /></Button>
        </div>;
      })}
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDraft({ ...draft, deliverables: [...draft.deliverables, { type: "", quantity: "1", specifications: "" }] })}><Plus /> Add deliverable</Button>
    </div>
    <FormRow label="Checklist (one item per line)" htmlFor="wp-check" error={errors.checklist} className="sm:col-span-2"><Textarea id="wp-check" rows={3} placeholder="Complete internal quality review" value={draft.checklist} disabled={busy} onChange={(e) => setDraft({ ...draft, checklist: e.target.value })} /></FormRow>
    <FormRow label="Additional instructions" htmlFor="wp-instr" className="sm:col-span-2"><Textarea id="wp-instr" rows={2} value={draft.instructions} disabled={busy} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} /></FormRow>
  </div>;

  return <div className="space-y-3 rounded-lg border p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">Work plan</span>
      {plan ? <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", STATUS_STYLE[plan.status])}>{WORK_PLAN_STATUS_LABELS[plan.status]}</span> : <span className="text-xs text-muted-foreground">Not created yet</span>}
    </div>
    {plan ? <div className="space-y-2 text-sm">
      <p className="font-medium">{plan.title}</p>
      {plan.description ? <p className="whitespace-pre-wrap text-muted-foreground">{plan.description}</p> : null}
      <p className="text-xs text-muted-foreground">Priority {humanize(plan.priority)}{plan.startDate ? ` · ${formatDay(plan.startDate)}` : ""}{plan.endDate ? ` → ${formatDay(plan.endDate)}` : ""}{plan.delegated ? " · Department Head may assign deliverables" : ""}</p>
      {plan.note ? <p className="rounded-md bg-muted/50 p-2 text-xs">Project Manager note: {plan.note}</p> : null}
      <ul className="divide-y rounded-md border">
        {plan.deliverables.map((d) => <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <span><span className="font-medium">{d.quantity} × {d.type}</span>{d.specifications ? <span className="text-xs text-muted-foreground"> · {d.specifications}</span> : null}</span>
          <span className="text-xs text-muted-foreground">
            {d.task ? <>{d.assignee?.name} · due {formatDay(d.deadline)} · <Link className="underline" href={`/tasks/${d.task.id}`}>{d.task.taskNumber}</Link> · <b className={d.task.status === "COMPLETED" ? "text-emerald-700" : ""}>{d.task.status === "COMPLETED" ? "Completed and verified" : humanize(d.task.status)}</b></> : "Pending · not assigned yet"}
          </span>
        </li>)}
      </ul>
      {plan.checklist.length ? <ul className="list-inside list-disc text-xs text-muted-foreground">{plan.checklist.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
    </div> : null}
    <div className="flex flex-wrap gap-2">
      {c.planEdit ? <Button size="sm" variant="outline" onClick={() => open("edit")}>{plan ? "Edit plan" : "Create work plan"}</Button> : null}
      {c.planSubmit ? <Button size="sm" disabled={busy} onClick={() => send({ action: "plan_submit" }, "Work plan sent to the Project Manager")}>Submit for approval</Button> : null}
      {c.planApprove ? <><Button size="sm" onClick={() => open("approve")}>Review &amp; approve</Button><Button size="sm" variant="outline" onClick={() => open("reject")}>Request changes</Button></> : null}
      {c.planDistribute ? <Button size="sm" onClick={() => open("distribute")}>Assign deliverables ({pending.length})</Button> : null}
    </div>

    <Dialog open={dialog !== null} onOpenChange={(o) => !o && !busy && setDialog(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {dialog === "edit" || dialog === "approve" ? <>
          <DialogHeader>
            <DialogTitle>{dialog === "edit" ? `${row.department.name} work plan` : `Review ${row.department.name} work plan`}</DialogTitle>
            <DialogDescription>{dialog === "edit" ? "A short work request. It goes to the Project Manager for approval; it is not a task yet." : "Adjust deliverables if needed, then approve. You then assign each deliverable to a team member."}</DialogDescription>
          </DialogHeader>
          {form}
          {dialog === "approve" ? <>
            <FormRow label="Note (optional)" htmlFor="wp-note"><Input id="wp-note" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} /></FormRow>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={delegate} onCheckedChange={(v) => setDelegate(v === true)} /> Let the Department Head assign the deliverables</label>
          </> : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>Cancel</Button>
            {dialog === "edit"
              ? <Button disabled={busy} onClick={() => send({ action: "plan_save", plan: toInput(draft) }, "Work plan saved")}>{busy ? <Spinner /> : null} Save draft</Button>
              : <Button disabled={busy} onClick={() => { const ok = workPlanInputSchema.safeParse(toInput(draft)); if (!ok.success) { setErrors(Object.fromEntries(ok.error.issues.map((i) => [i.path.join("."), i.message]))); return; } void send({ action: "plan_approve", note, delegate, plan: ok.data }, "Work plan approved"); }}>{busy ? <Spinner /> : null} Approve plan</Button>}
          </DialogFooter>
        </> : null}
        {dialog === "reject" ? <>
          <DialogHeader><DialogTitle>Request changes</DialogTitle><DialogDescription>The plan goes back to the Department Head as a draft, with your note.</DialogDescription></DialogHeader>
          <FormRow label="What should change?" htmlFor="wp-reason" required error={errors.reason}><Textarea id="wp-reason" value={note} maxLength={2000} disabled={busy} onChange={(e) => setNote(e.target.value)} /></FormRow>
          <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>Cancel</Button><Button disabled={busy || note.trim().length < MIN_REJECTION_REASON} onClick={() => send({ action: "plan_reject", reason: note }, "Sent back for changes")}>{busy ? <Spinner /> : null} Send back</Button></DialogFooter>
        </> : null}
        {dialog === "distribute" && plan ? <>
          <DialogHeader><DialogTitle>Assign deliverables</DialogTitle><DialogDescription>Each assigned deliverable becomes a task for that person. Leave a deliverable unassigned to do it later.</DialogDescription></DialogHeader>
          {errors.assignments ? <p role="alert" className="text-sm text-destructive">{errors.assignments}</p> : null}
          <div className="space-y-3">
            {pending.map((d) => {
              const a = assign[d.id] ?? { assignee: null, deadline: "", checklist: "" };
              const set = (patch: Partial<typeof a>) => setAssign((cur) => ({ ...cur, [d.id]: { ...a, ...patch } }));
              const index = pending.filter((x) => assign[x.id]?.assignee).findIndex((x) => x.id === d.id);
              return <div key={d.id} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
                <p className="text-sm font-medium sm:col-span-2">{d.quantity} × {d.type}</p>
                <FormRow label="Assign to" htmlFor={`as-${d.id}`} error={errors[`assignments.${index}.assignee`]}><EmployeePicker id={`as-${d.id}`} value={a.assignee} options={people} loading={peopleLoading} allowClear onChange={(assignee) => set({ assignee })} /></FormRow>
                <FormRow label="Deadline" htmlFor={`ad-${d.id}`} error={errors[`assignments.${index}.deadline`]}><Input id={`ad-${d.id}`} type="date" value={a.deadline} onChange={(e) => set({ deadline: e.target.value })} /></FormRow>
                <FormRow label="Checklist items for this person (one per line)" htmlFor={`ac-${d.id}`} className="sm:col-span-2"><Textarea id={`ac-${d.id}`} rows={2} value={a.checklist} onChange={(e) => set({ checklist: e.target.value })} /></FormRow>
              </div>;
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>Cancel</Button>
            <Button disabled={busy} onClick={() => send({ action: "plan_distribute", assignments: pending.filter((d) => assign[d.id]?.assignee).map((d) => ({ deliverableId: d.id, assignee: assign[d.id].assignee, deadline: assign[d.id].deadline, checklist: lines(assign[d.id].checklist) })) }, "Tasks created and assigned")}>{busy ? <Spinner /> : null} Create tasks</Button>
          </DialogFooter>
        </> : null}
      </DialogContent>
    </Dialog>
  </div>;
}
