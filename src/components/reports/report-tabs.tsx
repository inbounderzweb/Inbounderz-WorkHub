"use client";

import Link from "next/link";
import useSWR from "swr";
import { format } from "date-fns";
import { AlertTriangle, BarChart3, Clock, FileSpreadsheet, Lock } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Panel } from "@/components/dashboard/panel";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { TableSkeleton } from "@/components/shared/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { humanize } from "@/lib/constants";
import { fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type {
  DelaysReportDTO, DepartmentsReportDTO, EstimatesReportDTO, PeopleReportDTO, ProjectsReportDTO, ReportOptionsDTO, ReportSummaryDTO, TimesheetDTO,
} from "@/types/report";
import { DownloadReport, type Filters, fmtDateTime, fmtDay, fmtHours, fmtMoney, fmtPct, hrs, num, onTimeText, Stat, varianceTone } from "./shared";

export type TabProps = { options: ReportOptionsDTO; filters: Filters; set: (p: Partial<Filters>) => void; query: (extra?: Record<string, string | number>) => string };

const tooltipStyle = { borderRadius: 10, border: "1px solid var(--border)", fontSize: 12 };

function Loading() { return <div className="space-y-4"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div><TableSkeleton rows={6} cols={6} /></div>; }

function useReport<T>(view: string, query: string) {
  return useSWR<T>(`/api/reports/${view}${query}`, fetcher, { keepPreviousData: true });
}

function Toolbar({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2><div className="flex flex-wrap items-center gap-2">{children}</div></div>;
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export function SummaryTab({ options, query }: TabProps) {
  const q = query();
  const { data, error, mutate } = useReport<ReportSummaryDTO>("summary", q);
  if (error) return <ErrorState message={error.message} onRetry={() => mutate()} />;
  if (!data) return <Loading />;
  const h = data.hours;
  const t = data.tasks;
  const weekly = data.byWeek.map((w) => ({ week: format(new Date(w.week), "d MMM"), hours: Math.round((w.seconds / 3600) * 10) / 10 }));
  return (
    <div className="space-y-5">
      {data.warnings.length ? (
        <div className="space-y-1.5 rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {data.warnings.map((w) => <p key={w} className="flex gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{w}</p>)}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total hours worked" value={hrs(h.total)} sub={`${h.entries} entries · ${h.people} people · ${data.range.workingDays} working days`} rule="Time logged on tasks and tickets (timer and typed-in entries, plus timers running now). An entry counts on the day it started." />
        <Stat label="Project hours" value={hrs(h.project)} sub={`${hrs(h.internal)} internal (tickets with no project)`} rule="Hours on tasks or tickets that belong to a project." />
        <Stat label="Typed in by hand" value={hrs(h.manual)} sub={`${h.edited} entr${h.edited === 1 ? "y" : "ies"} corrected afterwards`} rule="Hours added manually instead of recorded by the timer. High numbers are worth a look before invoicing." tone={h.total && h.manual / h.total > 0.3 ? "text-amber-600" : undefined} />
        <Stat label="Daily-update hours" value={h.reported ? hrs(h.reported) : "—"} sub={h.reported ? `${h.total - h.reported >= 0 ? "+" : ""}${hrs(h.total - h.reported)} logged vs reported` : "No daily updates in this period"} rule="Hours people wrote in their daily updates. Self-reported, shown only to compare with logged time." />
        <Stat label="Tasks completed" value={t.completed} sub={`${t.created} created in the period`} />
        <Stat label="Completed on time" value={onTimeText(t.onTime, t.completedWithDue)} rule="Completed on or before the due date. Only tasks that had a due date count." tone={t.completedWithDue && t.onTime / t.completedWithDue < 0.7 ? "text-amber-600" : undefined} />
        <Stat label="Overdue now" value={t.overdueNow} sub={`${t.blockedNow} blocked`} tone={t.overdueNow ? "text-red-600" : undefined} />
        <Stat label="Projects" value={data.projects.active} sub={`active · ${data.projects.completedInRange} closed in period · ${data.projects.pastDeadline} past deadline`} />
        {data.money ? (
          <>
            <Stat label="Labour cost" value={fmtMoney(data.money.cost, data.currency)} sub={data.money.unratedSeconds ? `${hrs(data.money.unratedSeconds)} not priced (no cost rate)` : "Every hour priced"} rule="Each entry × the person's hourly cost on that day (see Cost rates)." tone={data.money.unratedSeconds ? "text-amber-600" : undefined} />
            <Stat label="Budget of active projects" value={fmtMoney(data.money.budgetOfActive, data.currency)} rule="Sum of budgets of projects still open, in the company currency." />
          </>
        ) : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Hours per week" description="Monday to Sunday">
          <div className="h-64 p-3">
            {h.total ? (
              <ResponsiveContainer>
                <BarChart data={weekly}><CartesianGrid vertical={false} strokeDasharray="3 3" className="stroke-border" /><XAxis dataKey="week" fontSize={11} tickLine={false} axisLine={false} /><YAxis fontSize={11} tickLine={false} axisLine={false} width={36} /><Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v} h`, "Hours"]} /><Bar dataKey="hours" fill="var(--primary)" radius={[4, 4, 0, 0]} /></BarChart>
              </ResponsiveContainer>
            ) : <EmptyState icon={BarChart3} title="No time logged" description="Hours appear when people use the task timer or add time." className="py-10" />}
          </div>
        </Panel>
        <Panel title="Hours by department">
          <div className="h-64 p-3">
            {data.byDepartment.length ? (
              <ResponsiveContainer>
                <BarChart data={data.byDepartment.map((d) => ({ name: d.name, hours: Math.round((d.seconds / 3600) * 10) / 10, color: d.color }))} layout="vertical" margin={{ left: 8 }}>
                  <XAxis type="number" fontSize={11} tickLine={false} axisLine={false} /><YAxis type="category" dataKey="name" fontSize={11} width={150} tickLine={false} axisLine={false} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v} h`, "Hours"]} />
                  <Bar dataKey="hours" radius={[0, 4, 4, 0]}>{data.byDepartment.map((d) => <Cell key={d.id} fill={d.color} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <EmptyState icon={BarChart3} title="No time logged" className="py-10" />}
          </div>
        </Panel>
      </div>
      {data.topProjects.length ? (
        <Panel title="Where the hours went" description="Projects with the most hours in this period">
          <Table>
            <TableHeader><TableRow><TableHead>Project</TableHead><TableHead className="text-right">Hours</TableHead><TableHead className="w-1/2">Share</TableHead></TableRow></TableHeader>
            <TableBody>{data.topProjects.map((p) => (
              <TableRow key={p.id}>
                <TableCell><Link href={`/reports/projects/${p.id}`} className="font-medium hover:text-primary hover:underline">{p.code} · {p.name}</Link></TableCell>
                <TableCell className={num}>{hrs(p.seconds)}</TableCell>
                <TableCell><div className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(p.seconds / Math.max(1, h.project)) * 100}%` }} /></div></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        </Panel>
      ) : null}
      <p className="text-xs text-muted-foreground">Covers: {options.scopeLabel}. Period {fmtDay(data.range.from)} to {fmtDay(data.range.to)}.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Timesheet                                                           */
/* ------------------------------------------------------------------ */

const KIND_LABEL: Record<string, string> = { TIMER: "Timer", MANUAL: "Typed in", RUNNING: "Running now" };

export function TimesheetTab({ options, filters, set, query }: TabProps) {
  const { data, error, isLoading, mutate } = useReport<TimesheetDTO>("timesheet", query({ page: filters.page, pageSize: filters.pageSize }));
  const fin = options.financials;
  return (
    <div className="space-y-4">
      <Toolbar title="Timesheet">
        <Select value={filters.kind || "__all"} onValueChange={(v) => set({ kind: v === "__all" ? "" : v })}>
          <SelectTrigger className="h-8 w-40"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="__all">All entries</SelectItem><SelectItem value="TIMER">Timer only</SelectItem><SelectItem value="MANUAL">Typed in by hand</SelectItem><SelectItem value="EDITED">Corrected afterwards</SelectItem><SelectItem value="RUNNING">Running now</SelectItem></SelectContent>
        </Select>
        <DownloadReport view="timesheet" query={query()} disabled={!data?.total} />
      </Toolbar>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      {data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Hours" value={hrs(data.totals.seconds)} sub={`${data.total} entries`} />
          <Stat label="Typed in by hand" value={hrs(data.totals.manualSeconds)} />
          <Stat label="Corrected entries" value={data.totals.editedEntries} rule="Entries whose times were changed after they were recorded. The original time is kept on the task." />
          {fin ? <Stat label="Labour cost" value={fmtMoney(data.totals.cost, data.currency)} sub={data.totals.unratedSeconds ? `${hrs(data.totals.unratedSeconds)} not priced (no cost rate)` : "Every hour priced"} tone={data.totals.unratedSeconds ? "text-amber-600" : undefined} /> : <Stat label="People" value={data.matrix.length} />}
        </div>
      ) : null}
      {data?.matrix.length ? (
        <Panel title="Hours by person and project" description="For the whole filter, not just this page">
          <div className="max-h-80 overflow-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Person</TableHead><TableHead>Projects</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
              <TableBody>{data.matrix.map((m) => (
                <TableRow key={m.user.id || "unknown"}>
                  <TableCell className="font-medium">{m.user.name}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{m.projects.map((p) => `${p.label}: ${hrs(p.seconds)}`).join(" · ")}</TableCell>
                  <TableCell className={num}>{hrs(m.seconds, 2)}</TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
        </Panel>
      ) : null}
      <Panel title="Time entries" description="Newest first">
        {isLoading && !data ? <TableSkeleton rows={8} cols={7} /> : !data?.items.length ? <EmptyState icon={Clock} title="No time entries" description="Nothing was logged in this period with these filters." className="py-12" /> : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>When</TableHead><TableHead>Person</TableHead><TableHead>Project</TableHead><TableHead>Work item</TableHead><TableHead>Entry</TableHead><TableHead className="text-right">Hours</TableHead>{fin ? <TableHead className="text-right">Cost</TableHead> : null}
                </TableRow></TableHeader>
                <TableBody>{data.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap text-xs">{fmtDateTime(e.startedAt)}<span className="block text-muted-foreground">to {e.endedAt ? format(new Date(e.endedAt), "HH:mm") : "now"}</span></TableCell>
                    <TableCell className="text-sm">{e.user?.name ?? "—"}<span className="block text-xs text-muted-foreground">{e.department?.name}</span></TableCell>
                    <TableCell className="text-sm">{e.project ? `${e.project.code} · ${e.project.name}` : <span className="text-muted-foreground">Internal</span>}</TableCell>
                    <TableCell className="max-w-72 text-sm"><Link href={e.source === "TASK" ? `/tasks/${e.itemId}` : `/tickets/${e.itemId}`} className="hover:text-primary hover:underline"><span className="text-muted-foreground">{e.number}</span> {e.title}</Link>{e.note ? <span className="block truncate text-xs text-muted-foreground italic">{e.note}</span> : null}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs"><Badge variant={e.kind === "TIMER" ? "secondary" : "outline"}>{KIND_LABEL[e.kind]}</Badge>{e.edited ? <Badge variant="outline" className="ml-1 border-amber-400 text-amber-700 dark:text-amber-300">Corrected</Badge> : null}</TableCell>
                    <TableCell className={num}>{hrs(e.seconds, 2)}</TableCell>
                    {fin ? <TableCell className={num}>{e.cost == null ? <span className="text-amber-600" title="No cost rate for this person on this day">No rate</span> : fmtMoney(e.cost, data.currency)}</TableCell> : null}
                  </TableRow>
                ))}</TableBody>
              </Table>
            </div>
            <div className="border-t p-3"><DataPagination page={data.page} pageSize={data.pageSize} total={data.total} totalPages={Math.max(1, Math.ceil(data.total / data.pageSize))} onPageChange={(page) => set({ page })} onPageSizeChange={(pageSize) => set({ pageSize })} label="entries" /></div>
          </>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Projects                                                            */
/* ------------------------------------------------------------------ */

function Late({ days, closed }: { days: number | null; closed: boolean }) {
  if (days == null) return <span className="text-muted-foreground">No deadline</span>;
  if (days > 0) return <span className="text-red-600 dark:text-red-400">{days} day{days === 1 ? "" : "s"} late</span>;
  if (closed) return <span className="text-emerald-600 dark:text-emerald-400">On time</span>;
  return <span className="text-muted-foreground">{-days} day{days === -1 ? "" : "s"} left</span>;
}

export function ProjectsTab({ options, filters, set, query }: TabProps) {
  const { data, error, isLoading, mutate } = useReport<ProjectsReportDTO>("projects", query());
  const fin = options.financials;
  return (
    <div className="space-y-4">
      <Toolbar title="Projects">
        <Select value={filters.status || "__all"} onValueChange={(v) => set({ status: v === "__all" ? "" : v })}>
          <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="__all">All statuses</SelectItem><SelectItem value="OPEN">Open</SelectItem><SelectItem value="CLOSED">Closed</SelectItem><SelectItem value="CANCELLED">Cancelled</SelectItem></SelectContent>
        </Select>
        <DownloadReport view="projects" query={query()} disabled={!data?.rows.length} />
      </Toolbar>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      {data ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Projects" value={data.rows.length} sub={`${data.rows.filter((r) => r.status === "COMPLETED").length} closed`} />
          <Stat label="Hours in period" value={hrs(data.totals.secondsInRange)} />
          <Stat label="Hours to date" value={hrs(data.totals.secondsToDate)} rule="Everything logged on these projects since they started, whatever the period." />
          {fin ? <Stat label="Labour cost to date" value={fmtMoney(data.totals.cost, data.currency)} sub={`Budgets: ${fmtMoney(data.totals.budget, data.currency)}`} /> : <Stat label="Late" value={data.rows.filter((r) => (r.daysLate ?? 0) > 0).length} sub="closed late or open past deadline" />}
        </div>
      ) : null}
      <Panel title="Project summary" description="Click a project for the full breakdown">
        {isLoading && !data ? <TableSkeleton rows={6} cols={8} /> : !data?.rows.length ? <EmptyState icon={FileSpreadsheet} title="No projects" description="No project matches these filters." className="py-12" /> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Project</TableHead><TableHead>Dates</TableHead><TableHead>Schedule</TableHead><TableHead className="text-right">Progress</TableHead>
                <TableHead className="text-right">Est.</TableHead><TableHead className="text-right">Logged to date</TableHead><TableHead className="text-right">In period</TableHead><TableHead className="text-right">Effort vs est.</TableHead>
                {fin ? <><TableHead className="text-right">Budget</TableHead><TableHead className="text-right">Labour cost</TableHead><TableHead className="text-right">Margin</TableHead></> : null}
              </TableRow></TableHeader>
              <TableBody>{data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="min-w-56">
                    <Link href={`/reports/projects/${r.id}${query()}`} className="font-medium hover:text-primary hover:underline">{r.code} · {r.name}</Link>
                    <span className="block text-xs text-muted-foreground">{humanize(r.status === "COMPLETED" ? "CLOSED" : r.status)}{r.client ? ` · ${r.client}` : ""}{r.manager ? ` · ${r.manager.name}` : ""}</span>
                    {r.partial ? <span className="text-xs text-amber-700 dark:text-amber-300">Your departments only</span> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{fmtDay(r.startDate)} → {fmtDay(r.endDate)}{r.completedOn ? <span className="block text-muted-foreground">Closed {fmtDay(r.completedOn)}</span> : null}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs"><Late days={r.daysLate} closed={r.status === "COMPLETED"} /></TableCell>
                  <TableCell className={num}>{r.tasks.percent}%<span className="block text-xs text-muted-foreground">{r.tasks.completed}/{r.tasks.total - r.tasks.cancelled} tasks{r.tasks.overdue ? ` · ${r.tasks.overdue} overdue` : ""}</span></TableCell>
                  <TableCell className={num}>{fmtHours(r.estimatedHours)}</TableCell>
                  <TableCell className={num}>{hrs(r.secondsToDate)}</TableCell>
                  <TableCell className={num}>{hrs(r.secondsInRange)}</TableCell>
                  <TableCell className={cn(num, varianceTone(r.effortVariancePct, 10))}>{fmtPct(r.effortVariancePct, true)}</TableCell>
                  {fin ? (r.money ? (
                    <>
                      <TableCell className={num}>{fmtMoney(r.money.budget, r.money.currency)}</TableCell>
                      <TableCell className={num}>{fmtMoney(r.money.costToDate, data.currency)}{!r.money.costComplete ? <span className="block text-xs text-amber-600" title="Some hours have no cost rate">+ {hrs(r.money.unratedSeconds)} unpriced</span> : null}</TableCell>
                      <TableCell className={cn(num, r.money.margin != null && r.money.margin < 0 && "text-red-600")}>{r.money.margin != null ? <>{fmtMoney(r.money.margin, data.currency)}<span className="block text-xs text-muted-foreground">{fmtPct(r.money.marginPct)}</span></> : <span className="text-xs text-muted-foreground">{r.money.budget == null ? "No budget" : !r.money.costComplete ? "Rates missing" : "Other currency"}</span>}</TableCell>
                    </>
                  ) : <TableCell colSpan={3} className="text-center text-xs text-muted-foreground"><Lock className="mr-1 inline size-3" />Whole project needed</TableCell>) : null}
                </TableRow>
              ))}</TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Departments                                                         */
/* ------------------------------------------------------------------ */

export function DepartmentsTab({ options, query }: TabProps) {
  const { data, error, isLoading, mutate } = useReport<DepartmentsReportDTO>("departments", query());
  const fin = options.financials;
  const total = data?.rows.reduce((n, r) => n + r.seconds, 0) ?? 0;
  return (
    <div className="space-y-4">
      <Toolbar title="Departments"><DownloadReport view="departments" query={query()} disabled={!data?.rows.length} /></Toolbar>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      <Panel title="Hours, capacity and delivery" description={data ? `${data.range.workingDays} working days in the period` : undefined}>
        {isLoading && !data ? <TableSkeleton rows={6} cols={8} /> : !data?.rows.length ? <EmptyState title="No departments" className="py-12" /> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Department</TableHead><TableHead className="text-right">People</TableHead><TableHead className="text-right">Hours</TableHead><TableHead className="text-right">Capacity</TableHead><TableHead className="text-right">Utilisation</TableHead>
                <TableHead className="text-right">Completed</TableHead><TableHead className="text-right">On time</TableHead><TableHead className="text-right">Overdue now</TableHead><TableHead className="text-right">Est. vs actual (completed)</TableHead>{fin ? <TableHead className="text-right">Labour cost</TableHead> : null}
              </TableRow></TableHeader>
              <TableBody>{data.rows.map((r) => {
                const v = r.estimatedOfCompleted ? Math.round(((r.actualOfCompleted / 3600 - r.estimatedOfCompleted) / r.estimatedOfCompleted) * 1000) / 10 : null;
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium"><span className="mr-2 inline-block size-2 rounded-full" style={{ background: r.color }} />{r.name}</TableCell>
                    <TableCell className={num}>{r.people}</TableCell>
                    <TableCell className={num}>{hrs(r.seconds)}<span className="block text-xs text-muted-foreground">{hrs(r.projectSeconds)} on projects</span></TableCell>
                    <TableCell className={num}>{r.capacitySeconds ? hrs(r.capacitySeconds, 0) : "—"}</TableCell>
                    <TableCell className={cn(num, r.utilisationPct != null && r.utilisationPct > 100 && "text-red-600")}>{fmtPct(r.utilisationPct)}</TableCell>
                    <TableCell className={num}>{r.tasksCompleted}</TableCell>
                    <TableCell className={num}>{onTimeText(r.onTime, r.completedWithDue)}</TableCell>
                    <TableCell className={cn(num, r.overdueNow && "text-red-600")}>{r.overdueNow}</TableCell>
                    <TableCell className={cn(num, varianceTone(v, 10))}>{r.estimatedOfCompleted != null ? <>{fmtHours(r.estimatedOfCompleted)} → {hrs(r.actualOfCompleted)}<span className="block text-xs">{fmtPct(v, true)}</span></> : "—"}</TableCell>
                    {fin ? <TableCell className={num}>{fmtMoney(r.cost, data.currency)}{r.unratedSeconds ? <span className="block text-xs text-amber-600">+ {hrs(r.unratedSeconds)} unpriced</span> : null}</TableCell> : null}
                  </TableRow>
                );
              })}</TableBody>
              <TableFooter><TableRow><TableCell className="font-semibold">Total</TableCell><TableCell /><TableCell className={num}>{hrs(total)}</TableCell><TableCell colSpan={fin ? 7 : 6} /></TableRow></TableFooter>
            </Table>
          </div>
        )}
      </Panel>
      <p className="text-xs text-muted-foreground">Capacity = working days × hours per day (Workload settings), from each person&apos;s joining date. It is shown only for whole departments you can see, and not when a project or client filter is on.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

export function PeopleTab({ options, query }: TabProps) {
  const { data, error, isLoading, mutate } = useReport<PeopleReportDTO>("people", query());
  const fin = options.financials;
  return (
    <div className="space-y-4">
      <Toolbar title="People"><DownloadReport view="people" query={query()} disabled={!data?.rows.length} /></Toolbar>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      <Panel title="Hours and delivery per person" description="Logged hours compared with capacity and with what people wrote in their daily updates">
        {isLoading && !data ? <TableSkeleton rows={8} cols={8} /> : !data?.rows.length ? <EmptyState title="Nobody to show" className="py-12" /> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Employee</TableHead><TableHead className="text-right">Hours</TableHead><TableHead className="text-right">Utilisation</TableHead><TableHead className="text-right">Days with time</TableHead><TableHead className="text-right">Daily updates</TableHead>
                <TableHead className="text-right">Completed</TableHead><TableHead className="text-right">On time</TableHead><TableHead className="text-right">Open / overdue</TableHead><TableHead className="text-right">Avg per task</TableHead>{fin ? <><TableHead className="text-right">Rate / h</TableHead><TableHead className="text-right">Labour cost</TableHead></> : null}
              </TableRow></TableHeader>
              <TableBody>{data.rows.map((r) => {
                const gap = r.reportedSeconds == null ? null : r.seconds - r.reportedSeconds;
                return (
                  <TableRow key={r.user.id}>
                    <TableCell className="min-w-44"><span className="font-medium">{r.user.name}</span><span className="block text-xs text-muted-foreground">{[r.department?.name, r.role].filter(Boolean).join(" · ")}</span></TableCell>
                    <TableCell className={num}>{hrs(r.seconds)}{r.internalSeconds ? <span className="block text-xs text-muted-foreground">{hrs(r.internalSeconds)} internal</span> : null}</TableCell>
                    <TableCell className={cn(num, r.utilisationPct != null && r.utilisationPct > 100 && "text-red-600")}>{fmtPct(r.utilisationPct)}{r.capacitySeconds ? <span className="block text-xs text-muted-foreground">of {hrs(r.capacitySeconds, 0)}</span> : null}</TableCell>
                    <TableCell className={num}>{r.daysLogged}</TableCell>
                    <TableCell className={num}>{r.reportedSeconds == null ? "—" : <>{hrs(r.reportedSeconds)}<span className={cn("block text-xs", gap != null && Math.abs(gap) > 3600 * 2 ? "text-amber-600" : "text-muted-foreground")}>{gap! >= 0 ? "+" : ""}{hrs(gap)} logged</span></>}</TableCell>
                    <TableCell className={num}>{r.tasksCompleted}</TableCell>
                    <TableCell className={num}>{onTimeText(r.onTime, r.completedWithDue)}</TableCell>
                    <TableCell className={num}>{r.openTasks}{r.overdueNow ? <span className="text-red-600"> / {r.overdueNow}</span> : null}</TableCell>
                    <TableCell className={num}>{hrs(r.avgSecondsPerTask)}</TableCell>
                    {fin ? <><TableCell className={num}>{r.hourlyCost == null ? <span className="text-xs text-amber-600">No rate</span> : fmtMoney(r.hourlyCost, data.currency)}</TableCell><TableCell className={num}>{fmtMoney(r.cost, data.currency)}{r.unratedSeconds ? <span className="block text-xs text-amber-600">+ {hrs(r.unratedSeconds)} unpriced</span> : null}</TableCell></> : null}
                  </TableRow>
                );
              })}</TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Estimates                                                           */
/* ------------------------------------------------------------------ */

export function EstimatesTab({ query }: TabProps) {
  const { data, error, isLoading, mutate } = useReport<EstimatesReportDTO>("estimates", query());
  const s = data?.summary;
  return (
    <div className="space-y-4">
      <Toolbar title="Estimate accuracy"><DownloadReport view="estimates" query={query()} disabled={!data?.rows.length} /></Toolbar>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      {s ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Completed tasks" value={s.completed} sub={`${s.withEstimate} had an estimate`} />
          <Stat label="Estimated vs logged" value={`${fmtHours(s.estimatedHours)} → ${hrs(s.actualSeconds)}`} sub={`${fmtPct(s.variancePct, true)} overall`} tone={varianceTone(s.variancePct, 10)} rule="Only tasks that had an estimate and some logged time." />
          <Stat label="Within ±20%" value={s.accurate} sub={`${s.over} over · ${s.under} under`} />
          <Stat label="Estimated, no time logged" value={s.noTime} rule="Completed with an estimate but no time logged: the effort is unknown." tone={s.noTime ? "text-amber-600" : undefined} />
        </div>
      ) : null}
      {data?.byDepartment.length ? (
        <Panel title="By department">
          <Table>
            <TableHeader><TableRow><TableHead>Department</TableHead><TableHead className="text-right">Tasks</TableHead><TableHead className="text-right">Estimated</TableHead><TableHead className="text-right">Logged</TableHead><TableHead className="text-right">Variance</TableHead></TableRow></TableHeader>
            <TableBody>{data.byDepartment.map((d) => <TableRow key={d.id ?? "none"}><TableCell>{d.name}</TableCell><TableCell className={num}>{d.tasks}</TableCell><TableCell className={num}>{fmtHours(d.estimatedHours)}</TableCell><TableCell className={num}>{hrs(d.actualSeconds)}</TableCell><TableCell className={cn(num, varianceTone(d.variancePct))}>{fmtPct(d.variancePct, true)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </Panel>
      ) : null}
      <Panel title="Tasks" description="Completed in the period, largest misses first">
        {isLoading && !data ? <TableSkeleton rows={6} cols={6} /> : !data?.rows.length ? <EmptyState title="No completed tasks with an estimate" className="py-12" /> : (
          <div className="overflow-x-auto"><Table>
            <TableHeader><TableRow><TableHead>Task</TableHead><TableHead>Project / department</TableHead><TableHead>Owner</TableHead><TableHead>Completed</TableHead><TableHead className="text-right">Estimated</TableHead><TableHead className="text-right">Logged</TableHead><TableHead className="text-right">Variance</TableHead></TableRow></TableHeader>
            <TableBody>{data.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="max-w-72"><Link href={`/tasks/${r.id}`} className="hover:text-primary hover:underline"><span className="text-muted-foreground">{r.number}</span> {r.title}</Link></TableCell>
                <TableCell className="text-xs">{r.project ?? "—"}<span className="block text-muted-foreground">{r.department}</span></TableCell>
                <TableCell className="text-sm">{r.owner ?? "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{fmtDay(r.completedAt)}</TableCell>
                <TableCell className={num}>{fmtHours(r.estimatedHours)}</TableCell>
                <TableCell className={num}>{hrs(r.seconds)}</TableCell>
                <TableCell className={cn(num, varianceTone(r.variancePct))}>{r.variancePct == null ? <span className="text-xs text-amber-600">No time</span> : fmtPct(r.variancePct, true)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table></div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Delays                                                              */
/* ------------------------------------------------------------------ */

export function DelaysTab({ query }: TabProps) {
  const { data, error, isLoading, mutate } = useReport<DelaysReportDTO>("delays", query());
  return (
    <div className="space-y-4">
      <Toolbar title="Delays and blockers"><DownloadReport view="delays" query={query()} disabled={!data?.tasks.length} /></Toolbar>
      <p className="text-xs text-muted-foreground">As of now, whatever the period: open work that is overdue or blocked.</p>
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      {data?.projects.length ? (
        <Panel title="Projects past their deadline">
          <Table>
            <TableHeader><TableRow><TableHead>Project</TableHead><TableHead>Manager</TableHead><TableHead>Deadline</TableHead><TableHead className="text-right">Days late</TableHead><TableHead className="text-right">Progress</TableHead><TableHead className="text-right">Open tasks</TableHead></TableRow></TableHeader>
            <TableBody>{data.projects.map((p) => <TableRow key={p.id}><TableCell><Link href={`/reports/projects/${p.id}`} className="font-medium hover:text-primary hover:underline">{p.code} · {p.name}</Link></TableCell><TableCell>{p.manager ?? "—"}</TableCell><TableCell>{fmtDay(p.endDate)}</TableCell><TableCell className={cn(num, "text-red-600")}>{p.daysLate}</TableCell><TableCell className={num}>{p.percent}%</TableCell><TableCell className={num}>{p.open}</TableCell></TableRow>)}</TableBody>
          </Table>
        </Panel>
      ) : null}
      <Panel title="Overdue and blocked tasks" description="Most overdue first">
        {isLoading && !data ? <TableSkeleton rows={6} cols={6} /> : !data?.tasks.length ? <EmptyState title="Nothing overdue or blocked" description="Every open task is on schedule." className="py-12" /> : (
          <div className="overflow-x-auto"><Table>
            <TableHeader><TableRow><TableHead>Task</TableHead><TableHead>Project / department</TableHead><TableHead>Owner</TableHead><TableHead>Status</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Days late</TableHead><TableHead>Blocker</TableHead><TableHead className="text-right">Logged</TableHead></TableRow></TableHeader>
            <TableBody>{data.tasks.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="max-w-64"><Link href={`/tasks/${t.id}`} className="hover:text-primary hover:underline"><span className="text-muted-foreground">{t.number}</span> {t.title}</Link></TableCell>
                <TableCell className="text-xs">{t.project ?? "—"}<span className="block text-muted-foreground">{t.department}</span></TableCell>
                <TableCell className="text-sm">{t.owner ?? <span className="text-amber-600">No owner</span>}</TableCell>
                <TableCell className="text-xs">{humanize(t.status)}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{fmtDay(t.dueDate)}</TableCell>
                <TableCell className={cn(num, t.daysLate && "text-red-600")}>{t.daysLate ?? "—"}</TableCell>
                <TableCell className="max-w-56 text-xs">{t.blocked ? <span className="text-amber-700 dark:text-amber-300">{t.reason || "Blocked"}</span> : "—"}</TableCell>
                <TableCell className={num}>{hrs(t.seconds)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table></div>
        )}
      </Panel>
    </div>
  );
}
