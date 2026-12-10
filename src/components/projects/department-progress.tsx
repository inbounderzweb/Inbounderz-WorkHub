"use client";

import Link from "next/link";
import useSWR from "swr";
import { format, formatDistanceToNow } from "date-fns";
import { Panel } from "@/components/dashboard/panel";
import { TaskStatusBadge } from "@/components/shared/badges";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { day } from "@/lib/dates";
import { fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { DepartmentProgress } from "@/types/department-progress";

const STATE: Record<DepartmentProgress["state"], { label: string; className: string }> = {
  COMPLETED: { label: "Completed", className: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300" },
  IN_PROGRESS: { label: "In progress", className: "border-blue-300 bg-blue-50 text-blue-800 dark:bg-blue-950/30 dark:text-blue-300" },
  NEEDS_ATTENTION: { label: "Needs attention", className: "border-red-300 bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300" },
  NOT_STARTED: { label: "Not started", className: "text-muted-foreground" },
  NO_TASKS: { label: "No tasks yet", className: "text-muted-foreground" },
};

const hours = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} m`;
};

function Figure({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return <div><dd className={cn("tabular text-base font-semibold", tone)}>{value}</dd><dt className="text-xs text-muted-foreground">{label}</dt></div>;
}

function Department({ d }: { d: DepartmentProgress }) {
  const c = d.counts;
  return (
    <article className="space-y-3 p-4" aria-label={`${d.name} progress`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="size-2.5 rounded-full" style={{ background: d.color }} />
          <h3 className="text-sm font-semibold">{d.name}</h3>
          {d.head ? <span className="text-xs text-muted-foreground">Head: {d.head}</span> : null}
          <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", STATE[d.state].className)}>{STATE[d.state].label}</span>
        </div>
        <span className="tabular text-lg font-semibold">{d.percent}%</span>
      </div>
      <Progress value={d.percent} className="h-2" aria-label={`${d.name} ${d.percent}% complete`} />
      <dl className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <Figure label="Completed" value={`${c.completed}/${c.total}`} />
        <Figure label="In progress" value={c.inProgress} />
        <Figure label="In review" value={c.inReview} />
        <Figure label="Not started" value={c.notStarted + c.onHold} />
        <Figure label="Overdue" value={c.overdue} tone={c.overdue ? "text-red-600" : undefined} />
        <Figure label="Checklist" value={d.checklist.total ? `${d.checklist.done}/${d.checklist.total}` : "—"} />
        <Figure label="Time worked" value={hours(d.loggedSeconds)} />
        <Figure label="Open tickets" value={d.openTickets} />
      </dl>

      {d.tasks.length ? (
        <ul className="divide-y rounded-lg border">
          {d.tasks.map((t) => (
            <li key={t.id}>
              <Link href={`/tasks/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-muted/50">
                <span className="min-w-0">
                  <span className="block truncate font-medium"><span className="font-mono text-xs text-muted-foreground">{t.number}</span> {t.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t.owner?.name ?? "No owner"}
                    {t.checklist.total ? ` · checklist ${t.checklist.done}/${t.checklist.total}` : ""}
                    {t.loggedSeconds ? ` · ${hours(t.loggedSeconds)}` : ""}
                    {t.dueDate ? <span className={t.overdue ? "font-medium text-red-600" : undefined}> · {t.overdue ? "overdue, was due" : "due"} {format(day(t.dueDate), "d MMM")}</span> : null}
                  </span>
                  {t.blockedReason ? <span className="block text-xs font-medium text-amber-700">Blocked: {t.blockedReason}</span> : null}
                </span>
                <TaskStatusBadge status={t.status} />
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Nobody in this department has a task on this project yet.</p>}

      {d.updates.length ? (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground uppercase">Latest updates</p>
          <ul className="space-y-1">
            {d.updates.map((u) => (
              <li key={u.id} className="text-xs">
                <Link href={`/tasks/${u.taskId}`} className="hover:underline">
                  <span className="font-medium">{u.by}</span> · {u.message}
                  <span className="text-muted-foreground"> · {u.taskNumber} · {formatDistanceToNow(new Date(u.at), { addSuffix: true })}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

/** Where each department's work on the project stands. Refreshes on its own. */
export function DepartmentProgressPanel({ projectId }: { projectId: string }) {
  const { data, error, mutate } = useSWR<DepartmentProgress[]>(`/api/projects/${projectId}/progress`, fetcher, { refreshInterval: 30_000 });
  return (
    <Panel title="Department progress" description="Tasks, time and latest updates for each department">
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} />
        : !data ? <div className="p-4"><Skeleton className="h-32" /></div>
        : !data.length ? <EmptyState title="No department work to show" className="py-8" />
        : <div className="divide-y">{data.map((d) => <Department key={d.id} d={d} />)}</div>}
    </Panel>
  );
}
