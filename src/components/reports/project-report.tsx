"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowLeft, Lock } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/shared/page-header";
import { DetailSkeleton } from "@/components/shared/skeletons";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { humanize } from "@/lib/constants";
import { fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { BreakdownRow, ProjectReportDTO } from "@/types/report";
import { DownloadReport, FilterBar, fmtDay, fmtHours, fmtMoney, fmtPct, hrs, num, onTimeText, Stat, useReportFilters, varianceTone } from "./shared";

function Breakdown({ title, rows, currency, money, extra }: { title: string; rows: (BreakdownRow & { department?: string | null })[]; currency: string; money: boolean; extra?: "quotation" | "department" }) {
  if (!rows.length) return null;
  return (
    <Panel title={title}>
      <div className="overflow-x-auto"><Table>
        <TableHeader><TableRow>
          <TableHead>{extra === "department" ? "Person" : "Department"}</TableHead><TableHead className="text-right">Tasks done</TableHead><TableHead className="text-right">On time</TableHead><TableHead className="text-right">Overdue</TableHead>
          <TableHead className="text-right">Estimated</TableHead><TableHead className="text-right">Logged to date</TableHead><TableHead className="text-right">In period</TableHead><TableHead className="text-right">Vs estimate</TableHead>
          {money ? <><TableHead className="text-right">Labour cost</TableHead>{extra === "quotation" ? <TableHead className="text-right">Dept. estimate</TableHead> : null}</> : null}
        </TableRow></TableHeader>
        <TableBody>{rows.map((r) => {
          const v = r.estimatedHours ? Math.round(((r.secondsToDate / 3600 - r.estimatedHours) / r.estimatedHours) * 1000) / 10 : null;
          return (
            <TableRow key={r.id ?? "none"}>
              <TableCell className="font-medium">{r.color ? <span className="mr-2 inline-block size-2 rounded-full" style={{ background: r.color }} /> : null}{r.name}{r.department ? <span className="block text-xs font-normal text-muted-foreground">{r.department}</span> : null}</TableCell>
              <TableCell className={num}>{r.tasks.completed}/{r.tasks.total}</TableCell>
              <TableCell className={num}>{onTimeText(r.tasks.onTime, r.tasks.withDue)}</TableCell>
              <TableCell className={cn(num, r.tasks.overdue && "text-red-600")}>{r.tasks.overdue}</TableCell>
              <TableCell className={num}>{fmtHours(r.estimatedHours)}</TableCell>
              <TableCell className={num}>{hrs(r.secondsToDate)}</TableCell>
              <TableCell className={num}>{hrs(r.secondsInRange)}</TableCell>
              <TableCell className={cn(num, varianceTone(v, 10))}>{fmtPct(v, true)}</TableCell>
              {money ? <><TableCell className={num}>{r.unratedSeconds ? <span className="text-xs text-amber-600" title="Some of these hours have no cost rate">{hrs(r.unratedSeconds)} unpriced</span> : fmtMoney(r.cost, currency)}</TableCell>{extra === "quotation" ? <TableCell className={num}>{fmtMoney(r.quotation ?? null, currency)}</TableCell> : null}</> : null}
            </TableRow>
          );
        })}</TableBody>
      </Table></div>
    </Panel>
  );
}

/** Everything about one project: dates, delivery, effort and (with permission) money, by department, person, milestone and task. */
export function ProjectReportView({ id }: { id: string }) {
  const { filters, set, query } = useReportFilters();
  const q = query({ id });
  const { data, error, mutate } = useSWR<ProjectReportDTO>(`/api/reports/project${q}`, fetcher, { keepPreviousData: true });
  const back = <Link href={`/reports${query()}${query() ? "&" : "?"}tab=projects`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> All projects</Link>;
  if (error) return <div className="space-y-4">{back}<ErrorState message={error.message} onRetry={() => mutate()} /></div>;
  if (!data) return <div className="space-y-4">{back}<DetailSkeleton /></div>;
  const p = data.project;
  const m = p.money;
  const closed = p.status === "COMPLETED";
  return (
    <div className="space-y-5">
      {back}
      <PageHeader
        title={`${p.code} · ${p.name}`}
        description={[humanize(closed ? "CLOSED" : p.status), p.client, p.manager ? `Managed by ${p.manager.name}` : ""].filter(Boolean).join(" · ")}
        actions={<DownloadReport view="project" query={q} />}
      />
      {p.partial ? <p className="flex items-center gap-2 rounded-lg border border-amber-300/60 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"><Lock className="size-4" />You see this project through your departments, so the figures cover only their work, and money is hidden.</p> : null}
      <FilterBar options={undefined} filters={filters} set={set} show={[]} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Planned" value={<span className="text-lg">{fmtDay(p.startDate)} → {fmtDay(p.endDate)}</span>} sub={p.firstWork ? `Work started ${fmtDay(p.firstWork)}` : "No time logged yet"} />
        <Stat label={closed ? "Closed" : "Schedule"} value={<span className="text-lg">{closed ? fmtDay(p.completedOn) : p.daysLate == null ? "No deadline" : p.daysLate > 0 ? `${p.daysLate} days late` : `${-p.daysLate} days left`}</span>} sub={closed && p.daysLate != null ? (p.daysLate > 0 ? `${p.daysLate} days after the deadline` : "On or before the deadline") : undefined} tone={p.daysLate && p.daysLate > 0 ? "text-red-600" : undefined} />
        <Stat label="Progress" value={`${p.tasks.percent}%`} sub={`${p.tasks.completed}/${p.tasks.total - p.tasks.cancelled} tasks · ${p.tasks.overdue} overdue · ${p.tasks.blocked} blocked`} />
        <Stat label="Hours" value={hrs(p.secondsToDate)} sub={`${fmtHours(p.estimatedHours)} estimated · ${fmtPct(p.effortVariancePct, true)} · ${hrs(p.secondsInRange)} in period`} tone={varianceTone(p.effortVariancePct, 10)} rule="Logged to date on this project's tasks and tickets, compared with the estimates of tasks that have one." />
        {m ? (
          <>
            <Stat label="Budget" value={fmtMoney(m.budget, m.currency)} sub={m.quotations != null ? `Department estimates: ${fmtMoney(m.quotations, data.currency)}` : undefined} />
            <Stat label="Labour cost to date" value={fmtMoney(m.costToDate, data.currency)} sub={m.costComplete ? `${fmtMoney(m.costInRange, data.currency)} in period` : `${hrs(m.unratedSeconds)} not priced (no cost rate)`} tone={m.costComplete ? undefined : "text-amber-600"} />
            <Stat label="Margin" value={m.margin != null ? fmtMoney(m.margin, data.currency) : "—"} sub={m.margin != null ? `${fmtPct(m.marginPct)} of budget` : m.budget == null ? "No budget set" : !m.costComplete ? "Shown once every hour has a cost rate" : "Budget is in another currency"} tone={m.margin != null && m.margin < 0 ? "text-red-600" : undefined} rule="Budget − labour cost to date. Labour only: other expenses are not included." />
            <Stat label="Budget used" value={fmtPct(m.burnPct)} sub={m.burnPct != null ? `at ${p.tasks.percent}% progress` : undefined} tone={m.burnPct != null && m.burnPct > p.tasks.percent + 10 ? "text-red-600" : undefined} rule="Labour cost to date ÷ budget. Above the progress % means the project is spending faster than it delivers." />
          </>
        ) : null}
      </div>
      {p.description ? <p className="text-sm text-muted-foreground">{p.description}</p> : null}
      <Breakdown title="By department" rows={data.departments} currency={data.currency} money={!!m} extra="quotation" />
      <Breakdown title="By person" rows={data.people} currency={data.currency} money={!!m} extra="department" />
      {data.milestones.length ? (
        <Panel title="Milestones">
          <Table>
            <TableHeader><TableRow><TableHead>Milestone</TableHead><TableHead>Status</TableHead><TableHead>Due</TableHead><TableHead>Completed</TableHead><TableHead className="text-right">Tasks</TableHead><TableHead className="text-right">Logged</TableHead></TableRow></TableHeader>
            <TableBody>{data.milestones.map((x) => <TableRow key={x.id}><TableCell className="font-medium">{x.title}</TableCell><TableCell className="text-sm">{humanize(x.status)}</TableCell><TableCell className="text-sm">{fmtDay(x.dueDate)}</TableCell><TableCell className="text-sm">{fmtDay(x.completedAt)}</TableCell><TableCell className={num}>{x.completed}/{x.tasks}</TableCell><TableCell className={num}>{hrs(x.seconds)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </Panel>
      ) : null}
      <Panel title="Tasks" description="Estimate against logged time, and how late each one finished">
        {!data.tasks.length ? <EmptyState title="No tasks" className="py-10" /> : (
          <div className="overflow-x-auto"><Table>
            <TableHeader><TableRow><TableHead>Task</TableHead><TableHead>Department / owner</TableHead><TableHead>Status</TableHead><TableHead>Due</TableHead><TableHead>Completed</TableHead><TableHead className="text-right">Days late</TableHead><TableHead className="text-right">Est.</TableHead><TableHead className="text-right">Logged</TableHead><TableHead className="text-right">Vs est.</TableHead>{m ? <TableHead className="text-right">Cost</TableHead> : null}</TableRow></TableHeader>
            <TableBody>{data.tasks.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="max-w-72"><Link href={`/tasks/${t.id}`} className="hover:text-primary hover:underline"><span className="text-muted-foreground">{t.number}</span> {t.title}</Link>{t.milestone ? <span className="block text-xs text-muted-foreground">{t.milestone}</span> : null}</TableCell>
                <TableCell className="text-xs">{t.department ?? "—"}<span className="block text-muted-foreground">{t.owner ?? "No owner"}</span></TableCell>
                <TableCell className="text-xs">{humanize(t.status)}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{fmtDay(t.dueDate)}</TableCell>
                <TableCell className="whitespace-nowrap text-xs">{fmtDay(t.completedAt)}</TableCell>
                <TableCell className={cn(num, t.daysLate && "text-red-600")}>{t.daysLate ?? "—"}</TableCell>
                <TableCell className={num}>{fmtHours(t.estimatedHours)}</TableCell>
                <TableCell className={num}>{hrs(t.seconds)}</TableCell>
                <TableCell className={cn(num, varianceTone(t.variancePct))}>{fmtPct(t.variancePct, true)}</TableCell>
                {m ? <TableCell className={num}>{t.cost == null && t.seconds ? <span className="text-xs text-amber-600" title="No cost rate for some of this time">Unpriced</span> : fmtMoney(t.cost, data.currency)}</TableCell> : null}
              </TableRow>
            ))}</TableBody>
          </Table></div>
        )}
      </Panel>
      {data.tickets.length ? (
        <Panel title="Tickets on this project">
          <Table>
            <TableHeader><TableRow><TableHead>Ticket</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Logged</TableHead></TableRow></TableHeader>
            <TableBody>{data.tickets.map((t) => <TableRow key={t.id}><TableCell><Link href={`/tickets/${t.id}`} className="hover:text-primary hover:underline"><span className="text-muted-foreground">{t.number}</span> {t.title}</Link></TableCell><TableCell className="text-xs">{humanize(t.status)}</TableCell><TableCell className={num}>{hrs(t.seconds)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </Panel>
      ) : null}
    </div>
  );
}
