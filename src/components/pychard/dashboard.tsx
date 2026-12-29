"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowUpRight, CalendarClock, Download, Flag, FolderKanban, Gauge, ListChecks } from "lucide-react";
import { CATEGORY, CATEGORY_ORDER } from "@/components/workload/meta";
import { fetcher, qs } from "@/lib/http";
import type { WorkloadEmployeesDTO, WorkloadOverviewDTO } from "@/types/dto";
import type { PychardCan, PychardDeadline, PychardOverviewDTO } from "@/types/pychard";
import { ActivityFeed } from "./activity-feed";
import { FilterBar, keepRange, usePychardFilters, type PychardFilters } from "./filters";
import { LiveBadge, usePychardLive } from "./use-live";
import { Empty, ErrorBox, Glass, HealthBadge, Kpi, PanelHead, ProgressBar, Ring, shortDay, Skeleton } from "./ui";
import { ThemeToggle } from "./theme";
import { TimeSpentPanel } from "./time-spent";

const REPORTS = [
  ["projects", "Project completion & health"],
  ["departments", "Department performance"],
  ["contributions", "Employee contributions"],
  ["time", "Time spent (hours)"],
  ["delayed", "Delayed & blocked tasks"],
  ["milestones", "Milestones"],
  ["activity", "Project activity"],
] as const;

export function ExportMenu({ can, filters }: { can: PychardCan; filters: PychardFilters }) {
  if (!can.reports) return null;
  const types = REPORTS.filter(([t]) => (t !== "contributions" || can.contributions) && (t !== "activity" || can.activity));
  return (
    <details className="relative">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-foreground/5 [&::-webkit-details-marker]:hidden">
        <Download className="size-4" /> Export
      </summary>
      <div className="py-glass absolute right-0 z-20 mt-2 w-64 rounded-xl p-1.5">
        <p className="px-2.5 py-1.5 text-[11px] text-muted-foreground">CSV, with the filters applied</p>
        {types.map(([t, label]) => (
          <a key={t} href={`/api/pychard/reports${qs({ type: t, ...filters })}`} className="block rounded-lg px-2.5 py-2 text-sm hover:bg-foreground/[0.07]" download>{label}</a>
        ))}
      </div>
    </details>
  );
}

function Deadlines({ items }: { items: PychardDeadline[] }) {
  const icon = { TASK: ListChecks, MILESTONE: Flag, PROJECT: FolderKanban };
  return (
    <Glass>
      <PanelHead eyebrow="Next 14 days" title="Upcoming deadlines" />
      {!items.length ? <Empty title="Nothing due soon" /> : (
        <ul className="max-h-[420px] divide-y divide-border overflow-y-auto">
          {items.map((d) => {
            const Icon = icon[d.kind];
            const href = d.kind === "TASK" ? `/tasks/${d.id}` : d.project ? `/pychard/projects/${d.project.id}` : "#";
            return (
              <li key={`${d.kind}-${d.id}`}>
                <Link href={href} className="flex items-center gap-3 px-5 py-2.5 hover:bg-foreground/[0.03]">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{d.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{d.project?.name ?? ""}{d.owner ? ` · ${d.owner.name}` : ""}</span>
                  </span>
                  <span className="py-num shrink-0 text-xs text-muted-foreground">{shortDay(d.due)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Glass>
  );
}

function WorkloadPanel({ filters }: { filters: PychardFilters }) {
  const { data, error } = useSWR<{ overview: WorkloadOverviewDTO; employees: WorkloadEmployeesDTO }>(`/api/pychard/workload${qs({ department: filters.department, project: filters.project, pageSize: 8 })}`, fetcher);
  if (error) return null;
  return (
    <Glass>
      <PanelHead eyebrow="This week" title="Employee workload" description="Same figures as the Workload page. Rebalancing is always a manual decision there." action={<Link href="/workload" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">Rebalance <ArrowUpRight className="size-3" /></Link>} />
      {!data ? <div className="p-5"><Skeleton className="h-40" /></div> : (
        <div className="space-y-5 p-5">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-foreground/5" aria-label="Workload distribution">
            {CATEGORY_ORDER.map((c) => data.overview.total ? <span key={c} title={`${CATEGORY[c].label}: ${data.overview.counts[c]}`} style={{ width: `${(data.overview.counts[c] / data.overview.total) * 100}%`, background: CATEGORY[c].color }} /> : null)}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
            {CATEGORY_ORDER.map((c) => (
              <p key={c} className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="size-2 rounded-full" style={{ background: CATEGORY[c].color }} />{CATEGORY[c].label}<span className="py-num ml-auto text-foreground">{data.overview.counts[c]}</span>
              </p>
            ))}
          </div>
          <ul className="space-y-2.5">
            {data.employees.items.map((e) => (
              <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_7rem_2.75rem] items-center gap-3 text-sm">
                <Link href={`/pychard/people/${e.id}${keepRange(filters)}`} className="truncate hover:text-primary">{e.name}<span className="ml-1.5 text-xs text-muted-foreground">{e.department?.name}</span></Link>
                <span className="h-1.5 overflow-hidden rounded-full bg-foreground/[0.07]"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, e.utilization)}%`, background: CATEGORY[e.category].color }} /></span>
                <span className="py-num text-right text-xs text-muted-foreground">{e.utilization}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Glass>
  );
}

export function PychardDashboard() {
  const { filters, query } = usePychardFilters();
  const live = usePychardLive();
  const { data, error, mutate } = useSWR<PychardOverviewDTO>(`/api/pychard/overview${query}`, fetcher, { keepPreviousData: true });

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="py-eyebrow">Project intelligence</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">Pychard <span className="bg-gradient-to-r from-violet-600 via-indigo-600 to-sky-600 dark:from-violet-300 dark:via-indigo-300 dark:to-sky-300 bg-clip-text text-transparent">3D</span></h1>
          <p className="mt-1 text-sm text-muted-foreground">Every figure comes from live tasks, milestones and reviews in projects you can see.{data ? ` Date-based figures cover ${data.range.from} to ${data.range.to}.` : ""}</p>
        </div>
        <div className="flex items-center gap-2">
          <LiveBadge state={live} />
          <ThemeToggle />
          {data ? <ExportMenu can={data.can} filters={filters} /> : null}
        </div>
      </header>

      <Glass as="div" className="px-5 py-4"><FilterBar options={data?.filters} /></Glass>

      {error ? <ErrorBox error={error} onRetry={() => mutate()} /> : !data ? (
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
            <Glass as="div" className="flex items-center gap-5 px-5 py-4 sm:col-span-2">
              <Ring percent={data.progress.percent} sub="overall" />
              <div className="space-y-1.5 text-sm">
                <p className="py-eyebrow">Overall progress</p>
                <p><span className="py-num font-semibold">{data.progress.completed}</span> <span className="text-muted-foreground">of {data.progress.total - data.progress.cancelled} tasks completed</span></p>
                <p className="text-xs text-muted-foreground">{data.progress.inProgress} in progress · {data.progress.overdue} overdue · {data.progress.blocked} blocked</p>
              </div>
            </Glass>
            <Kpi label="Total projects" value={data.totals.projects} tone="blue" />
            <Kpi label="Active" value={data.totals.active} tone="violet" />
            <Kpi label="Closed" value={data.totals.completed} tone="green" />
            <Kpi label="Delayed" value={data.totals.delayed} tone="red" hint={`${data.totals.atRisk} more at risk`} />
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Glass className="xl:col-span-2">
              <PanelHead eyebrow="Project health" title="Projects" description="Worst first. Each label lists the reasons behind it." />
              {!data.projects.length ? <Empty title="No projects match">Change the filters, or ask to be added to a project.</Empty> : (
                <ul className="max-h-[560px] divide-y divide-border overflow-y-auto">
                  {data.projects.map((p) => (
                    <li key={p.id}>
                      <Link href={`/pychard/projects/${p.id}`} className="grid gap-3 px-5 py-3.5 hover:bg-foreground/[0.03] sm:grid-cols-[minmax(0,1fr)_10rem_7rem]">
                        <span className="min-w-0">
                          <span className="flex items-center gap-2"><span className="truncate font-medium">{p.name}</span><HealthBadge health={p.health} /></span>
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{p.code}{p.manager ? ` · ${p.manager.name}` : ""} · {p.reasons.join(" · ")}</span>
                        </span>
                        <span className="flex flex-col justify-center gap-1.5">
                          <ProgressBar p={p.progress} />
                          <span className="py-num text-[11px] text-muted-foreground">{p.progress.percent}% · {p.progress.completed}/{p.progress.total - p.progress.cancelled} tasks</span>
                        </span>
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground sm:justify-end"><CalendarClock className="size-3.5" />{shortDay(p.endDate)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Glass>
            <Deadlines items={data.deadlines} />
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Glass>
              <PanelHead eyebrow="Contributions" title="Departments" description={`Tasks by department across the selected projects. "Done in range" counts completions between ${data.range.from} and ${data.range.to}.`} />
              {!data.departments.length ? <Empty title="No department work yet" /> : (
                <ul className="divide-y divide-border">
                  {data.departments.map((d) => (
                    <li key={d.id}>
                      <Link href={`/pychard/departments/${d.id}${keepRange(filters)}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)_4.5rem] items-center gap-4 px-5 py-3 hover:bg-foreground/[0.03]">
                        <span className="flex min-w-0 items-center gap-2.5"><span className="size-2.5 shrink-0 rounded-full" style={{ background: d.color }} /><span className="truncate text-sm font-medium">{d.name}</span></span>
                        <span className="space-y-1"><ProgressBar p={d.progress} /><span className="block text-[11px] text-muted-foreground">{d.progress.completed}/{d.progress.total - d.progress.cancelled} · {d.people} people{d.progress.blocked ? ` · ${d.progress.blocked} blocked` : ""}</span></span>
                        <span className="text-right"><span className="py-num block text-sm font-semibold">{d.completedInRange}</span><span className="text-[11px] text-muted-foreground">done in range</span></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Glass>
            {data.can.workload ? <WorkloadPanel filters={filters} /> : (
              <Glass className="flex flex-col items-center justify-center px-6 py-10 text-center text-sm text-muted-foreground"><Gauge className="mb-2 size-5" />Workload isn&apos;t part of your Pychard access.</Glass>
            )}
          </div>

          <TimeSpentPanel filters={filters} />

          {data.can.activity ? <ActivityFeed from={filters.from} to={filters.to} project={filters.project || undefined} /> : null}
        </>
      )}
    </div>
  );
}
