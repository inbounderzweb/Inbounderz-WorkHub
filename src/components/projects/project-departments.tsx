"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Info, XCircle } from "lucide-react";
import { Panel } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { FormRow } from "@/components/shared/form-row";
import { DeliverablesEditor, type DeliverableDraft } from "@/components/tickets/deliverables-editor";
import { AssignHeadDialog } from "./assign-head-dialog";
import { WorkPlanSection } from "./work-plan-section";
import { useEmployeeOptions } from "@/hooks/use-options";
import { CURRENCIES, DEFAULT_CURRENCY, DEPARTMENT_TASK_STATUS_LABELS, MIN_REJECTION_REASON, humanize, type DepartmentTaskStatus } from "@/lib/constants";
import { formatDay } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { api, ApiClientError } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import { departmentActionSchema } from "@/lib/validations/handover";
import { cn } from "@/lib/utils";
import type { ProjectDepartmentDTO, ProjectDetailDTO } from "@/types/dto";

const REVIEW_STYLE = { PENDING: "border-amber-200 bg-amber-50 text-amber-800", APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-700", REJECTED: "border-rose-200 bg-rose-50 text-rose-700" } as const;
const TASK_STYLE: Record<DepartmentTaskStatus, string> = {
  NOT_CREATED: "border-slate-200 bg-slate-50 text-slate-600", ASSIGNED: "border-sky-200 bg-sky-50 text-sky-700", IN_PROGRESS: "border-violet-200 bg-violet-50 text-violet-700",
  UNDER_REVIEW: "border-amber-200 bg-amber-50 text-amber-800", COMPLETED: "border-emerald-200 bg-emerald-50 text-emerald-700", ON_HOLD: "border-orange-200 bg-orange-50 text-orange-700",
};
const pill = "rounded-full border px-2 py-0.5 text-[11px] font-medium";

type Draft = { assignees: string[]; amount: string; currency: string; quotationNote: string; startDate: string; deadline: string; instructions: string; deliverables: DeliverableDraft[] };
const emptyDraft = (currency: string): Draft => ({ assignees: [], amount: "", currency, quotationNote: "", startDate: "", deadline: "", instructions: "", deliverables: [] });

/**
 * The departments Sales asked for. Everyone who can see the project sees them (informational). Only the
 * Project Manager gets the buttons: approve or reject a department, then assign it, which is the only thing
 * that creates a task. The work status shown is the task's own, separate from the request status.
 */
export function ProjectDepartments({ project, onChanged }: { project: ProjectDetailDTO; onChanged: () => void }) {
  const rows = project.departmentRequests;
  const [dialog, setDialog] = useState<{ kind: "reject" | "assign"; row: ProjectDepartmentDTO } | null>(null);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<Draft>(emptyDraft(project.currency ?? DEFAULT_CURRENCY));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<{ rowId: string; departmentId: string; name: string } | null>(null);
  const { data: people, isLoading: peopleLoading } = useEmployeeOptions({ department: dialog?.kind === "assign" ? dialog.row.department.id : "", status: "ACTIVE" }, dialog?.kind === "assign");

  async function act(row: ProjectDepartmentDTO, input: unknown, done: string) {
    const parsed = departmentActionSchema.safeParse(input);
    if (!parsed.success) { setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]))); return; }
    setBusy(true); setErrors({});
    try {
      await api(`/api/projects/${project.id}/departments/${row.id}`, { method: "POST", body: parsed.data });
      toast.success(done); setDialog(null); onChanged();
    } catch (err) { handleFormError(err); if (err instanceof ApiClientError) setErrors(err.fieldErrors ?? {}); }
    finally { setBusy(false); }
  }

  if (!rows.length) return null;
  const anyManage = rows.some((r) => r.can.approve || r.can.reject || r.can.assign);

  return <>
    <div id="project-departments" />
    <Panel title="Requested departments" description="Naming a department only lets its team see the request. A task exists only after the Project Manager assigns the department.">
      <ul className="divide-y">
        {rows.map((r) => <li key={r.id} className="space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 font-medium"><span className="size-2 rounded-full" style={{ backgroundColor: r.department.color }} />{r.department.name}</span>
            <span className={cn(pill, REVIEW_STYLE[r.review.status])}>{humanize(r.review.status)}</span>
            <span className={cn(pill, TASK_STYLE[r.taskStatus])} title="Work status of this department's task. It is independent of the request status.">Work: {DEPARTMENT_TASK_STATUS_LABELS[r.taskStatus]}</span>
          </div>
          <p className="whitespace-pre-wrap">{r.requirements}</p>
          {r.review.status !== "REJECTED" ? <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">Department Head:</span>
            {r.head ? <span className={cn("font-medium", !r.head.active && "text-destructive")}>{r.head.user.name}{r.head.active ? "" : " (inactive)"}</span> : <span className="font-medium text-amber-700">Not assigned</span>}
            {r.can.assignHead ? <Button size="xs" variant="outline" onClick={() => setPicking({ rowId: r.id, departmentId: r.department.id, name: r.department.name })}>{r.head ? "Change" : "Assign Department Head"}</Button> : null}
          </div> : null}
          <WorkPlanSection projectId={project.id} row={r} onChanged={onChanged} />
          {r.review.note ? <p className="text-xs text-muted-foreground">Project Manager note: {r.review.note}</p> : null}
          {r.assigned ? <dl className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
            <div><dt className="text-xs text-muted-foreground">Responsible</dt><dd>{r.assignees.map((a) => a.name).join(", ")}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Start → deadline</dt><dd>{formatDay(r.startDate)} → {formatDay(r.deadline)}</dd></div>
            {r.quotation ? <div><dt className="text-xs text-muted-foreground">Quotation</dt><dd>{r.quotation.amount !== null ? formatMoney(r.quotation.amount, r.quotation.currency) : "—"}{r.quotation.note ? ` · ${r.quotation.note}` : ""}</dd></div> : null}
            {r.task ? <div><dt className="text-xs text-muted-foreground">Task</dt><dd><Link className="font-medium underline" href={`/tasks/${r.task.id}`}>{r.task.taskNumber}</Link></dd></div> : null}
            <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Instructions</dt><dd className="whitespace-pre-wrap">{r.instructions}</dd></div>
            {r.deliverables.length ? <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Deliverables</dt><dd>{r.deliverables.map((d) => `${d.quantity} × ${d.type}`).join(", ")}</dd></div> : null}
          </dl> : r.review.status !== "REJECTED" ? <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Info className="size-3.5" /> For information only. No task has been created and nobody needs to start until the Project Manager assigns this department.</p> : null}
          {r.can.approve || r.can.reject || r.can.assign ? <div className="flex flex-wrap gap-2">
            {r.can.approve ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(r, { action: "approve" }, `${r.department.name} approved`)}><CheckCircle2 /> Approve</Button> : null}
            {r.can.reject ? <Button size="sm" variant="outline" disabled={busy} onClick={() => { setErrors({}); setReason(""); setDialog({ kind: "reject", row: r }); }}><XCircle /> Reject</Button> : null}
            {r.can.assign ? <Button size="sm" disabled={busy} onClick={() => { setErrors({}); setDraft(emptyDraft(project.currency ?? DEFAULT_CURRENCY)); setDialog({ kind: "assign", row: r }); }}>Assign &amp; create task</Button> : null}
          </div> : null}
          {r.history.length ? <details><summary className="cursor-pointer text-xs font-medium text-muted-foreground">History</summary>
            <ol className="mt-1 space-y-1 text-xs">{r.history.map((e, i) => <li key={i}>{formatDay(e.at)} · {e.actor?.name ?? "System"} · {humanize(e.action)}{e.note ? ` — ${e.note}` : ""}</li>)}</ol>
          </details> : null}
        </li>)}
      </ul>
      {!anyManage && project.handover?.requestStatus === "PENDING_VERIFICATION" ? <p className="border-t p-4 text-xs text-muted-foreground">The Project Manager will verify this request, then review and assign each department.</p> : null}
    </Panel>

    <AssignHeadDialog projectId={project.id} target={picking} onClose={() => setPicking(null)} onAssigned={onChanged} />
    <Dialog open={!!dialog} onOpenChange={(o) => !o && !busy && setDialog(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{dialog?.kind === "reject" ? `Reject ${dialog.row.department.name}` : `Assign ${dialog?.row.department.name ?? ""}`}</DialogTitle>
          <DialogDescription>{dialog?.kind === "reject" ? "This department won't be needed. Its head is informed." : "This creates the task and notifies the responsible people."}</DialogDescription>
        </DialogHeader>
        {dialog?.kind === "reject" ? <FormRow label="Reason" htmlFor="dr-reason" required error={errors.reason}><Textarea id="dr-reason" value={reason} maxLength={2000} disabled={busy} onChange={(e) => setReason(e.target.value)} /></FormRow> : dialog ? <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label="Responsible team member(s)" htmlFor="dr-people" required error={errors.assignees} description="The first person owns the task; others collaborate." className="sm:col-span-2">
            <EmployeePicker id="dr-people" multiple options={people} loading={peopleLoading} value={draft.assignees} onChange={(assignees) => setDraft({ ...draft, assignees })} emptyText="No active people in this department." />
          </FormRow>
          <FormRow label="Quotation / cost estimate" htmlFor="dr-amount" error={errors["quotation.amount"]}><Input id="dr-amount" type="number" min={0} step="any" value={draft.amount} disabled={busy} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} /></FormRow>
          <FormRow label="Currency" htmlFor="dr-currency"><Select value={draft.currency} onValueChange={(currency) => setDraft({ ...draft, currency })}><SelectTrigger id="dr-currency" className="w-full"><SelectValue /></SelectTrigger><SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></FormRow>
          <FormRow label="Quotation note" htmlFor="dr-qnote" className="sm:col-span-2"><Input id="dr-qnote" value={draft.quotationNote} disabled={busy} onChange={(e) => setDraft({ ...draft, quotationNote: e.target.value })} /></FormRow>
          <FormRow label="Start date" htmlFor="dr-start" required error={errors.startDate}><Input id="dr-start" type="date" value={draft.startDate} disabled={busy} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} /></FormRow>
          <FormRow label="Deadline" htmlFor="dr-deadline" required error={errors.deadline}><Input id="dr-deadline" type="date" value={draft.deadline} disabled={busy} onChange={(e) => setDraft({ ...draft, deadline: e.target.value })} /></FormRow>
          <FormRow label="Task instructions" htmlFor="dr-instructions" required error={errors.instructions} className="sm:col-span-2"><Textarea id="dr-instructions" rows={4} value={draft.instructions} disabled={busy} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} /></FormRow>
          <FormRow label="Deliverables" htmlFor="dr-deliverables" className="sm:col-span-2"><div id="dr-deliverables"><DeliverablesEditor value={draft.deliverables} onChange={(deliverables) => setDraft({ ...draft, deliverables })} disabled={busy} errorFor={(i, f) => errors[`deliverables.${i}.${f}`]} /></div></FormRow>
        </div> : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setDialog(null)}>Cancel</Button>
          <Button variant={dialog?.kind === "reject" ? "destructive" : "default"} disabled={busy || (dialog?.kind === "reject" && reason.trim().length < MIN_REJECTION_REASON)}
            onClick={() => dialog && act(dialog.row, dialog.kind === "reject" ? { action: "reject", reason } : { action: "assign", assignees: draft.assignees, quotation: { amount: draft.amount, currency: draft.currency, note: draft.quotationNote }, startDate: draft.startDate, deadline: draft.deadline, instructions: draft.instructions, deliverables: draft.deliverables }, dialog.kind === "reject" ? `${dialog.row.department.name} rejected` : "Task created and assigned")}>
            {dialog?.kind === "reject" ? "Reject department" : "Create task & assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
