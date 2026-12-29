"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronRight, Flag, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useDepartmentOptions } from "@/hooks/use-options";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { MAX_STAGE_NAME, MAX_STAGES, type StageConfig } from "@/lib/stages";
import { humanize } from "@/lib/constants";
import type { PychardImpactDTO, PychardStage, PychardStageTask, PychardWorkspaceDTO } from "@/types/pychard";
import { day, Empty, Glass, PanelHead, ProgressBar, shortDay, StageBadge } from "./ui";

/** Tasks in one stage, opened from a node (3D), a stage button (2D) or a chapter. */
export function StageDetail({ projectId, stage, unstaged, onClose }: { projectId: string; stage: PychardStage | null; unstaged?: boolean; onClose: () => void }) {
  const key = unstaged ? "__unstaged" : stage?.key;
  const open = !!key;
  const { data } = useSWR<PychardStageTask[]>(open && !stage?.terminal ? `/api/pychard/projects/${projectId}/stages/${key}` : null, fetcher);
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="dark pychard w-full overflow-y-auto border-border sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{unstaged ? "Tasks without a stage" : stage?.name}</SheetTitle>
          <SheetDescription>{unstaged ? "They count in the project's progress. Give each one a stage from its task page." : stage ? `${stage.progress.percent}% complete · ${stage.progress.total} tasks` : ""}</SheetDescription>
        </SheetHeader>
        {stage && !unstaged ? (
          <div className="space-y-4 px-4">
            <div className="flex flex-wrap items-center gap-2"><StageBadge status={stage.status} />{stage.expectedCompletion ? <span className="text-xs text-muted-foreground">Expected {day(stage.expectedCompletion)}</span> : null}</div>
            <ProgressBar p={stage.progress} />
            <dl className="grid grid-cols-4 gap-2 text-center">
              {([["Pending", stage.progress.pending], ["Active", stage.progress.inProgress], ["Done", stage.progress.completed], ["Blocked", stage.progress.blocked]] as const).map(([l, v]) => (
                <div key={l} className="rounded-lg bg-foreground/[0.04] py-2"><dd className="py-num text-lg font-semibold">{v}</dd><dt className="text-[11px] text-muted-foreground">{l}</dt></div>
              ))}
            </dl>
            {stage.departments.length ? <p className="text-sm"><span className="text-muted-foreground">Departments: </span>{stage.departments.map((d) => d.name).join(", ")}</p> : null}
            {stage.people.length ? <p className="text-sm"><span className="text-muted-foreground">People: </span>{stage.people.map((p) => p.name).join(", ")}</p> : null}
          </div>
        ) : null}
        {stage?.terminal ? <p className="px-4 text-sm text-muted-foreground">This stage is reached when the Project Manager closes the project. It holds no tasks.</p> : (
          <ul className="mt-2 divide-y divide-border border-t border-border">
            {!data ? <li className="px-4 py-6 text-sm text-muted-foreground">Loading tasks…</li> : !data.length ? <li className="px-4 py-6 text-sm text-muted-foreground">No tasks.</li> : data.map((t) => (
              <li key={t.id}>
                <Link href={`/tasks/${t.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-foreground/[0.04]">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm"><span className="font-mono text-xs text-muted-foreground">{t.taskNumber}</span><span className="truncate">{t.title}</span></span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {humanize(t.status)}{t.owner ? ` · ${t.owner.name}` : " · Unassigned"}{t.department ? ` · ${t.department.name}` : ""}{t.dueDate ? ` · due ${shortDay(t.dueDate)}` : ""}
                    </span>
                  </span>
                  {t.isBlocked ? <AlertTriangle className="size-4 shrink-0" style={{ color: "var(--py-blocked)" }} aria-label="Blocked" /> : t.isOverdue ? <span className="shrink-0 text-[11px] font-medium" style={{ color: "var(--py-late)" }}>Overdue</span> : null}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** What a late or blocked task holds up, following the task dependencies. */
export function ImpactPanel({ projectId }: { projectId: string }) {
  const { data } = useSWR<PychardImpactDTO>(`/api/pychard/projects/${projectId}/impact`, fetcher);
  return (
    <Glass>
      <PanelHead eyebrow="Dependencies" title="Delay impact" description="Confirmed: tasks that are overdue or blocked now. Estimated: the work and milestones that would slip if they stay that way." />
      {!data ? <div className="h-24 animate-pulse motion-reduce:animate-none" /> : !data.roots.length ? <Empty title="Nothing is holding up other work">No open task is overdue or blocked.</Empty> : (
        <ul className="divide-y divide-border">
          {data.roots.map((r) => (
            <li key={r.task.id} className="space-y-2 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ color: r.reason === "BLOCKED" ? "var(--py-blocked)" : "var(--py-late)", background: "color-mix(in oklch, var(--foreground) 6%, transparent)" }}>{r.reason === "BLOCKED" ? "Blocked" : `${r.daysLate} day(s) late`}</span>
                <Link href={`/tasks/${r.task.id}`} className="text-sm font-medium hover:text-primary">{r.task.taskNumber} · {r.task.title}</Link>
                {r.task.owner ? <span className="text-xs text-muted-foreground">{r.task.owner.name}</span> : null}
                {r.threatensDeadline ? <span className="text-[11px] font-semibold" style={{ color: "var(--py-late)" }}>Estimated to push work past the project deadline</span> : null}
              </div>
              {r.affectedTasks.length ? (
                <p className="text-xs text-muted-foreground"><span className="font-medium">Estimated risk:</span> would hold up {r.affectedTasks.length} task(s): {r.affectedTasks.slice(0, 6).map((t) => <Link key={t.id} href={`/tasks/${t.id}`} className="mr-2 hover:text-foreground">{t.taskNumber}{t.depth > 1 ? ` (via ${t.depth - 1})` : ""}</Link>)}{r.affectedTasks.length > 6 ? "…" : ""}</p>
              ) : <p className="text-xs text-muted-foreground">Nothing depends on it.</p>}
              {r.affectedMilestones.length ? <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Flag className="size-3" />Estimated risk to milestones: {r.affectedMilestones.map((m) => m.title).join(", ")}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </Glass>
  );
}

export function MilestonesPanel({ milestones }: { milestones: PychardWorkspaceDTO["milestones"] }) {
  return (
    <Glass>
      <PanelHead eyebrow="Timeline" title="Milestones" />
      {!milestones.length ? <Empty title="No milestones" /> : (
        <ol className="space-y-3 p-5">
          {milestones.map((m) => {
            const pct = m.taskCount ? Math.round((m.completedTaskCount / m.taskCount) * 100) : 0;
            const late = m.status !== "COMPLETED" && m.dueDate && new Date(m.dueDate) < new Date();
            return (
              <li key={m.id} className="grid grid-cols-[1fr_6rem] items-center gap-3 text-sm">
                <span className="min-w-0"><span className="block truncate font-medium">{m.title}</span><span className="text-xs" style={{ color: late ? "var(--py-late)" : undefined }}>{m.status === "COMPLETED" ? "Completed" : late ? `Overdue · ${day(m.dueDate)}` : `Due ${day(m.dueDate)}`} · {m.completedTaskCount}/{m.taskCount} tasks</span></span>
                <span className="h-1.5 overflow-hidden rounded-full bg-foreground/[0.07]"><span className="block h-full rounded-full" style={{ width: `${m.status === "COMPLETED" ? 100 : pct}%`, background: "var(--py-done)" }} /></span>
              </li>
            );
          })}
        </ol>
      )}
    </Glass>
  );
}

type Row = { key?: string; name: string; enabled: boolean; departments: string[]; terminal: boolean };

/** Add, rename, reorder and switch off stages, and pick which departments suggest each one. */
export function StageSettingsDialog({ projectId, config, open, onOpenChange, onSaved }: { projectId: string; config: StageConfig[]; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const [rows, setRows] = useState<Row[]>(() => config.map((s) => ({ ...s })));
  const [busy, setBusy] = useState(false);
  const { data: departments } = useDepartmentOptions(open);
  const movable = rows.filter((r) => !r.terminal);
  const terminal = rows.filter((r) => r.terminal);

  const update = (i: number, patch: Partial<Row>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: number) => setRows((list) => {
    const next = [...list];
    const j = i + by;
    if (j < 0 || j >= movable.length) return list;
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const toggleDept = (i: number, id: string) => setRows((list) => list.map((r, j) => {
    if (j === i) return { ...r, departments: r.departments.includes(id) ? r.departments.filter((d) => d !== id) : [...r.departments, id] };
    // A department suggests one stage, so picking it here removes it elsewhere.
    return { ...r, departments: r.departments.filter((d) => d !== id) };
  }));

  async function save() {
    setBusy(true);
    try {
      await api(`/api/pychard/projects/${projectId}/stages`, { method: "PUT", body: { stages: [...movable, ...terminal].map(({ key, name, enabled, departments: d }) => ({ key, name: name.trim(), enabled, departments: d })) } });
      toast.success("Stages saved");
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't save the stages");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="dark pychard max-h-[90dvh] overflow-y-auto border-border sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Workflow stages</DialogTitle>
          <DialogDescription>Rename, reorder or switch stages off. Stages are never deleted, so tasks keep their place. Departments listed on a stage get it suggested for their new tasks; it&apos;s only a suggestion.</DialogDescription>
        </DialogHeader>
        <ol className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.key ?? `new-${i}`} className="rounded-xl border border-border p-3">
              <div className="flex items-center gap-2">
                <span className="py-num w-5 text-xs text-muted-foreground">{i + 1}</span>
                <input aria-label="Stage name" className="py-field h-8 min-w-0 flex-1" value={r.name} maxLength={MAX_STAGE_NAME} onChange={(e) => update(i, { name: e.target.value })} />
                {!r.terminal ? (
                  <>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Move down" disabled={i >= movable.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  </>
                ) : <span className="text-[11px] text-muted-foreground">Always last</span>}
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={r.enabled} onCheckedChange={(v) => update(i, { enabled: v })} aria-label={`${r.name} enabled`} />On</label>
              </div>
              {!r.terminal && departments?.length ? (
                <div className="mt-2 flex flex-wrap gap-1.5 pl-7">
                  {departments.map((d) => {
                    const on = r.departments.includes(d.id);
                    return <button key={d.id} type="button" onClick={() => toggleDept(i, d.id)} aria-pressed={on} className="rounded-full border px-2 py-0.5 text-[11px] transition-colors" style={{ borderColor: on ? d.color : "var(--border)", background: on ? `color-mix(in oklch, ${d.color} 20%, transparent)` : undefined, color: on ? undefined : "var(--muted-foreground)" }}>{d.name}</button>;
                  })}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        <Button type="button" variant="outline" disabled={rows.length >= MAX_STAGES} onClick={() => setRows((list) => [...list.filter((r) => !r.terminal), { name: "New stage", enabled: true, departments: [], terminal: false }, ...list.filter((r) => r.terminal)])}><Plus /> Add stage</Button>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy || rows.some((r) => r.name.trim().length < 2)} onClick={() => void save()}>{busy ? <Spinner /> : null} Save stages</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
