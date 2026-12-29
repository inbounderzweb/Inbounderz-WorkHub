"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { format } from "date-fns";
import { toast } from "sonner";
import { CalendarClock, CircleCheck, Pause, Play, Plus, Repeat, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { FormRow } from "@/components/shared/form-row";
import { PriorityBadge } from "@/components/shared/badges";
import { useOpenForm } from "@/components/shared/form-route";
import { useTaskDepartmentOptions } from "@/hooks/use-options";
import { useProjectTeam } from "@/hooks/use-work-options";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { day } from "@/lib/dates";
import { TASK_PRIORITIES, humanize, type TaskPriority } from "@/lib/constants";
import {
  MAX_RECURRING_MONTHS,
  MONTH_STATE_LABELS,
  RECURRING_DURATION_PRESETS,
  RECURRING_STATUS_LABELS,
  periodLabel,
  periodOf,
  type MonthState,
  type RecurringStatus,
} from "@/lib/recurring";
import { cn } from "@/lib/utils";
import type { RecurringServiceDetailDTO, RecurringServiceDTO } from "@/types/dto";

const MONTH_STYLE: Record<MonthState, string> = {
  COMPLETED: "bg-emerald-100 text-emerald-700",
  IN_REVIEW: "bg-violet-100 text-violet-700",
  IN_PROGRESS: "bg-sky-100 text-sky-700",
  OVERDUE: "bg-red-100 text-red-700",
  PENDING: "bg-amber-100 text-amber-800",
  UPCOMING: "bg-slate-100 text-slate-600",
  ON_HOLD: "bg-orange-100 text-orange-700",
  CANCELLED: "bg-slate-100 text-slate-400 line-through",
};

const STATUS_STYLE: Record<RecurringStatus, string> = {
  ACTIVE: "bg-emerald-100 text-emerald-700",
  PAUSED: "bg-orange-100 text-orange-700",
  CANCELLED: "bg-slate-100 text-slate-500",
  ENDED: "bg-slate-100 text-slate-600",
};

function Pill({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={cn("rounded-full px-1.5 py-px text-[10px] font-semibold whitespace-nowrap", className)}>{children}</span>;
}

function durationText(svc: RecurringServiceDTO) {
  if (svc.durationType === "UNLIMITED") return `From ${periodLabel(svc.startPeriod)} · unlimited until project closure`;
  return `${svc.durationMonths} month${svc.durationMonths === 1 ? "" : "s"} · ${periodLabel(svc.startPeriod)} – ${periodLabel(svc.endPeriod!)}`;
}

function ProgressLine({ svc }: { svc: RecurringServiceDTO }) {
  const p = svc.progress;
  return (
    <div className="space-y-1">
      {p.percent != null ? <Progress value={p.percent} className="h-1.5 max-w-72" /> : null}
      <p className="text-xs text-muted-foreground">
        {p.percent != null ? `${p.percent}% · ${p.completed} of ${p.totalMonths! - p.cancelled} months completed` : `${p.completed} month${p.completed === 1 ? "" : "s"} completed to date`}
        {p.pending ? ` · ${p.pending} open` : ""}
        {p.overdue ? <span className="font-medium text-red-600"> · {p.overdue} overdue</span> : null}
        {p.current ? ` · this month: ${MONTH_STATE_LABELS[p.current].toLowerCase()}` : ""}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Add a deliverable: one-time (existing task form) or monthly         */
/* ------------------------------------------------------------------ */

type Duration = "1" | "3" | "6" | "12" | "custom" | "unlimited";

function AddDeliverableDialog({ projectId, open, onOpenChange, onCreated }: { projectId: string; open: boolean; onOpenChange: (o: boolean) => void; onCreated: (svc: RecurringServiceDetailDTO) => void }) {
  const openForm = useOpenForm();
  const [frequency, setFrequency] = useState<"" | "once" | "monthly">("");
  const [title, setTitle] = useState("");
  const [department, setDepartment] = useState("");
  const [duration, setDuration] = useState<Duration>("unlimited");
  const [customMonths, setCustomMonths] = useState("");
  const [startPeriod, setStartPeriod] = useState(() => periodOf(new Date()));
  const [deliveryDay, setDeliveryDay] = useState("25");
  const [firstDueDate, setFirstDueDate] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("MEDIUM");
  const [owner, setOwner] = useState<string | null>(null);
  const [backupOwner, setBackupOwner] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");
  const [checklist, setChecklist] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const { data: departments } = useTaskDepartmentOptions(open && frequency === "monthly");
  const { data: team, isLoading: teamLoading } = useProjectTeam(open && department ? projectId : null, department, true);
  const people = team?.map((m) => ({ id: m.id, name: m.name, email: m.email, employeeId: m.employeeId, subtitle: m.designation || humanize(m.projectRole) }));

  function close(o: boolean) {
    if (pending) return;
    onOpenChange(o);
    if (!o) { setFrequency(""); setErrors({}); }
  }

  async function submit() {
    const months = duration === "unlimited" ? null : duration === "custom" ? customMonths : duration;
    if (duration === "custom" && !customMonths) { setErrors({ durationMonths: "Enter the number of months, or choose Unlimited" }); return; }
    setPending(true);
    setErrors({});
    try {
      const svc = await api<RecurringServiceDetailDTO>(`/api/projects/${projectId}/recurring`, {
        method: "POST",
        body: {
          title, department, durationMonths: months, startPeriod, deliveryDay: Number(deliveryDay), firstDueDate: firstDueDate || null,
          priority, owner, backupOwner, instructions, checklist: checklist.split("\n").map((l) => l.trim()).filter(Boolean),
        },
      });
      toast.success(svc.progress.generated ? `${svc.title}: this month's task is created. The next one opens on the 1st of next month.` : `${svc.title}: the first task opens on the 1st of ${svc.startPeriod ? periodLabel(svc.startPeriod) : "its start month"}.`);
      onCreated(svc);
      close(false);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrors(err.fieldErrors ?? {});
        toast.error(err.message);
      } else toast.error("Couldn't add the recurring service");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a deliverable</DialogTitle>
          <DialogDescription>How frequently does the client require this deliverable?</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Frequency">
          {([["once", "One-time", "A single task, using the usual task form."], ["monthly", "Monthly recurring", "A separate task for every month, tracked on its own."]] as const).map(([v, label, hint]) => (
            <button key={v} type="button" role="radio" aria-checked={frequency === v} onClick={() => setFrequency(v)}
              className={cn("rounded-lg border p-3 text-left transition hover:bg-muted/50", frequency === v && "border-primary ring-2 ring-primary/30")}>
              <span className="block text-sm font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </button>
          ))}
        </div>

        {frequency === "once" ? (
          <p className="text-sm text-muted-foreground">One-time deliverables keep the existing task workflow: assignment, dates, submission and approval work as they do today.</p>
        ) : null}

        {frequency === "monthly" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow label="Deliverable" htmlFor="rs-title" required error={errors.title} className="sm:col-span-2">
              <Input id="rs-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Social Media Poster Design" />
            </FormRow>
            <FormRow label="Department" htmlFor="rs-dept" required error={errors.department} className="sm:col-span-2">
              <Select value={department} onValueChange={(v) => { setDepartment(v); setOwner(null); setBackupOwner(null); }}>
                <SelectTrigger id="rs-dept" className="w-full"><SelectValue placeholder="Who does the work?" /></SelectTrigger>
                <SelectContent>{departments?.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormRow>
            <FormRow label="How many months is this service required?" error={errors.durationMonths} className="sm:col-span-2">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Duration">
                {([...RECURRING_DURATION_PRESETS.map((n) => [String(n), `${n} month${n === 1 ? "" : "s"}`]), ["custom", "Custom"], ["unlimited", "Unlimited until project closure"]] as [Duration, string][]).map(([v, label]) => (
                  <Button key={v} type="button" size="sm" role="radio" aria-checked={duration === v} variant={duration === v ? "default" : "outline"} onClick={() => setDuration(v)}>{label}</Button>
                ))}
              </div>
              {duration === "custom" ? (
                <Input type="number" min={1} max={MAX_RECURRING_MONTHS} value={customMonths} onChange={(e) => setCustomMonths(e.target.value)} placeholder="Number of months" className="mt-2 w-40" aria-label="Number of months" />
              ) : null}
            </FormRow>
            <FormRow label="Service start month" htmlFor="rs-start" required error={errors.startPeriod}>
              <Input id="rs-start" type="month" value={startPeriod} onChange={(e) => setStartPeriod(e.target.value)} />
            </FormRow>
            <FormRow label="Monthly delivery day" htmlFor="rs-day" required error={errors.deliveryDay} description="Due on this day each month (last day in shorter months).">
              <Input id="rs-day" type="number" min={1} max={31} value={deliveryDay} onChange={(e) => setDeliveryDay(e.target.value)} />
            </FormRow>
            <FormRow label="First task due date" htmlFor="rs-first" error={errors.firstDueDate} description="Optional. Overrides the delivery day for month 1 only.">
              <Input id="rs-first" type="date" value={firstDueDate} onChange={(e) => setFirstDueDate(e.target.value)} />
            </FormRow>
            <FormRow label="Priority" htmlFor="rs-priority">
              <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
                <SelectTrigger id="rs-priority" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{humanize(p)}</SelectItem>)}</SelectContent>
              </Select>
            </FormRow>
            <FormRow label="Assigned employee" htmlFor="rs-owner" error={errors.owner} description={department ? "Leave empty for the department head to assign each month." : "Choose a department first."}>
              <EmployeePicker id="rs-owner" options={people} loading={teamLoading} value={owner} onChange={setOwner} allowClear disabled={!department} placeholder="Select employee" />
            </FormRow>
            <FormRow label="Backup employee" htmlFor="rs-backup" error={errors.backupOwner} description="Optional. Added as a collaborator each month.">
              <EmployeePicker id="rs-backup" options={people?.filter((p) => p.id !== owner)} loading={teamLoading} value={backupOwner} onChange={setBackupOwner} allowClear disabled={!department} placeholder="Select backup" />
            </FormRow>
            <FormRow label="Instructions and deliverable requirements" htmlFor="rs-instructions" error={errors.instructions} className="sm:col-span-2">
              <Textarea id="rs-instructions" rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="What must be delivered each month?" />
            </FormRow>
            <FormRow label="Checklist" htmlFor="rs-checklist" description="One item per line; copied into every month." className="sm:col-span-2">
              <Textarea id="rs-checklist" rows={2} value={checklist} onChange={(e) => setChecklist(e.target.value)} placeholder={"8 posters\nClient approval"} />
            </FormRow>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={pending}>Cancel</Button>
          {frequency === "once" ? (
            <Button onClick={() => { close(false); openForm("/tasks/new", { project: projectId }); }}>Continue to task form</Button>
          ) : frequency === "monthly" ? (
            <Button onClick={submit} disabled={pending || !title.trim() || !department}>{pending ? <Spinner /> : null} Create monthly tasks</Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* One service: every month in order                                   */
/* ------------------------------------------------------------------ */

function ServiceDialog({ id, open, onOpenChange, onChanged }: { id: string | null; open: boolean; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const { data, error, mutate } = useSWR<RecurringServiceDetailDTO>(open && id ? `/api/recurring/${id}` : null, fetcher);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);

  async function act(action: "pause" | "resume" | "cancel") {
    if (!data) return;
    setPending(true);
    try {
      await mutate(await api<RecurringServiceDetailDTO>(`/api/recurring/${data.id}/actions`, { method: "POST", body: { action, reason } }), { revalidate: false });
      toast.success(action === "pause" ? "Service paused" : action === "resume" ? "Service resumed" : "Service cancelled");
      setCancelling(false);
      setReason("");
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't update the service");
    } finally {
      setPending(false);
    }
  }

  const p = data?.progress;
  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <Repeat className="size-4 text-sky-600" /> {data?.title ?? "Recurring service"}
            {data ? <Pill className={STATUS_STYLE[data.status]}>{RECURRING_STATUS_LABELS[data.status]}</Pill> : null}
          </DialogTitle>
          <DialogDescription>{data ? `${durationText(data)} · due day ${data.deliveryDay} · ${data.department?.name ?? ""}` : "Loading…"}</DialogDescription>
        </DialogHeader>

        {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : !data ? <div className="flex justify-center py-8"><Spinner /></div> : (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                ["Total months", p!.totalMonths ?? "Unlimited"],
                ["Completed", p!.completed],
                ["Pending", p!.pending],
                ["Overdue", p!.overdue],
                ["This month", p!.current ? MONTH_STATE_LABELS[p!.current] : "—"],
              ].map(([label, value]) => (
                <div key={label as string} className="rounded-lg bg-muted/50 p-2">
                  <dt className="text-[11px] text-muted-foreground uppercase">{label}</dt>
                  <dd className={cn("text-sm font-semibold", label === "Overdue" && Number(value) > 0 && "text-red-600")}>{value}</dd>
                </div>
              ))}
            </dl>
            <ProgressLine svc={data} />
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span><span className="text-muted-foreground">Owner:</span> {data.owner?.name ?? "Department head assigns"}</span>
              {data.backupOwner ? <span><span className="text-muted-foreground">Backup:</span> {data.backupOwner.name}</span> : null}
              <span className="inline-flex items-center gap-1"><span className="text-muted-foreground">Priority:</span> <PriorityBadge priority={data.priority} /></span>
            </div>
            {data.instructions ? <p className="rounded-lg bg-muted/40 p-3 text-sm whitespace-pre-wrap">{data.instructions}</p> : null}
            {data.endReason ? <p className="text-sm text-muted-foreground">Stopped{data.endedAt ? ` on ${format(new Date(data.endedAt), "d MMM yyyy")}` : ""}: {data.endReason}</p> : null}

            <ol className="divide-y rounded-lg border">
              {data.months.map((m) => (
                <li key={m.period}>
                  <Link href={`/tasks/${m.taskId}`} className="flex items-center gap-3 px-3 py-2 hover:bg-muted/40">
                    <span className="w-16 shrink-0 text-xs text-muted-foreground">Month {m.index}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{m.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        <span className="font-mono">{m.taskNumber}</span>
                        {m.owner ? ` · ${m.owner.name}` : " · unassigned"}
                        {m.dueDate ? ` · due ${format(day(m.dueDate), "d MMM")}` : ""}
                        {m.completedAt ? ` · done ${format(new Date(m.completedAt), "d MMM")}` : ""}
                      </span>
                    </span>
                    <Pill className={MONTH_STYLE[m.state]}>{MONTH_STATE_LABELS[m.state]}</Pill>
                  </Link>
                </li>
              ))}
              {!data.months.length ? <li className="px-3 py-4 text-sm text-muted-foreground">No months yet. The first task opens on the 1st of its start month.</li> : null}
            </ol>

            {cancelling ? (
              <FormRow label="Why is this service being cancelled?" htmlFor="rs-reason" description="Months already started or finished are kept. Upcoming months are cancelled. Other services and tasks are not affected.">
                <Textarea id="rs-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
              </FormRow>
            ) : null}
          </div>
        )}

        {data?.can.manage && ["ACTIVE", "PAUSED"].includes(data.status) ? (
          <DialogFooter className="gap-2 sm:justify-between">
            {cancelling ? (
              <>
                <Button variant="outline" onClick={() => setCancelling(false)} disabled={pending}>Keep service</Button>
                <Button variant="destructive" onClick={() => act("cancel")} disabled={pending || reason.trim().length < 3}>{pending ? <Spinner /> : null} Cancel service</Button>
              </>
            ) : (
              <>
                <Button variant="ghost" className="text-red-600" onClick={() => setCancelling(true)}><XCircle /> Cancel service</Button>
                {data.status === "ACTIVE" ? (
                  <Button variant="outline" onClick={() => act("pause")} disabled={pending}><Pause /> Pause</Button>
                ) : (
                  <Button onClick={() => act("resume")} disabled={pending}><Play /> Resume</Button>
                )}
              </>
            )}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */

export function ProjectRecurringServices({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const { data, error, isLoading, mutate } = useSWR<RecurringServiceDTO[]>(`/api/projects/${projectId}/recurring`, fetcher);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="overflow-hidden rounded-lg bg-card shadow-card">
      <div className="flex items-center justify-between gap-2 border-b p-3">
        <p className="text-sm text-muted-foreground">Monthly deliverables. Each month is its own task, assigned, submitted and approved separately.</p>
        {canManage ? <Button size="sm" onClick={() => setAdding(true)}><Plus /> Add deliverable</Button> : null}
      </div>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : isLoading && !data ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : !data?.length ? (
        <EmptyState icon={CalendarClock} title="No recurring services" description={canManage ? "Add a monthly deliverable, such as poster design every month." : undefined} className="py-8" />
      ) : (
        <ul className="divide-y">
          {data.map((svc) => (
            <li key={svc.id}>
              <button type="button" onClick={() => setOpenId(svc.id)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/40">
                {svc.status === "ENDED" ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <Repeat className="mt-0.5 size-4 shrink-0 text-sky-600" />}
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {svc.title}
                    <Pill className={STATUS_STYLE[svc.status]}>{RECURRING_STATUS_LABELS[svc.status]}</Pill>
                    {svc.progress.overdue ? <Pill className={MONTH_STYLE.OVERDUE}>{svc.progress.overdue} overdue</Pill> : null}
                  </span>
                  <span className="block text-xs text-muted-foreground">{durationText(svc)} · {svc.department?.name} · {svc.owner?.name ?? "unassigned"}</span>
                  <ProgressLine svc={svc} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <AddDeliverableDialog projectId={projectId} open={adding} onOpenChange={setAdding} onCreated={(svc) => { mutate(); setOpenId(svc.id); }} />
      <ServiceDialog id={openId} open={!!openId} onOpenChange={(o) => !o && setOpenId(null)} onChanged={() => mutate()} />
    </div>
  );
}
