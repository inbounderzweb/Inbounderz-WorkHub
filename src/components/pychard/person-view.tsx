"use client";

import Link from "next/link";
import useSWR from "swr";
import { formatDistanceToNow } from "date-fns";
import { ArrowLeft, Info } from "lucide-react";
import { Bar, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TASK_PRIORITIES, humanize } from "@/lib/constants";
import { fetcher } from "@/lib/http";
import type { PychardContributionDTO } from "@/types/pychard";
import { CHART_TOOLTIP } from "./department-view";
import { FilterBar, keepRange, usePychardFilters } from "./filters";
import { Empty, ErrorBox, Glass, PanelHead, Skeleton } from "./ui";
import { ThemeToggle } from "./theme";

/** One figure with the plain-language rule behind it. */
function Metric({ label, value, rule, tone }: { label: string; value: React.ReactNode; rule: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-border p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="py-num mt-1 text-2xl font-semibold" style={{ color: tone }}>{value}</p>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{rule}</p>
    </div>
  );
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function PychardPersonView({ id }: { id: string }) {
  const { filters, query } = usePychardFilters();
  const { data, error, mutate } = useSWR<PychardContributionDTO>(`/api/pychard/people/${id}${query}`, fetcher, { keepPreviousData: true });

  if (error) return <ErrorBox error={error} onRetry={() => mutate()} />;
  if (!data) return <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-96" /></div>;
  const c = data.completed;
  const effortRatio = c.effort.estimatedHours ? c.effort.actualHours / c.effort.estimatedHours : null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link href={data.person.department ? `/pychard/departments/${data.person.department.id}${keepRange(filters)}` : "/pychard"} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {data.person.department?.name ?? "Pychard overview"}</Link>
        <ThemeToggle />
      </div>
      <header>
        <p className="py-eyebrow">Contribution</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">{data.person.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{[data.person.designation, data.person.department?.name].filter(Boolean).join(" · ")} · {data.range.from} to {data.range.to}</p>
      </header>
      <Glass as="div" className="px-5 py-4"><FilterBar show={["from", "to"]} /></Glass>

      <Glass as="div" className="flex gap-3 px-5 py-4 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" />
        <p>There is no single score. Each figure below states exactly what it counts, using verified records only (task status, reviews, due dates and tracked time) in projects you can see. Activity volume is never treated as productivity.</p>
      </Glass>

      <section aria-label="Right now" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Metric label="Open tasks" value={data.now.open} rule="Owned tasks not yet completed or cancelled." />
        <Metric label="In progress" value={data.now.inProgress} rule="In progress, in review or sent back for changes." />
        <Metric label="Pending" value={data.now.pending} rule="Backlog, to do or on hold." />
        <Metric label="Overdue" value={data.now.overdue} rule="Open tasks past their due date." tone={data.now.overdue ? "var(--py-late)" : undefined} />
        <Metric label="Blocked" value={data.now.blocked} rule="Open tasks with a reported blocker." tone={data.now.blocked ? "var(--py-blocked)" : undefined} />
      </section>

      <section aria-label="In the range" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Completed" value={c.total} rule="Owned tasks completed in the range." />
        <Metric label="Verified by a reviewer" value={`${c.verified}/${c.total}`} rule={`Approved by someone else through review. ${c.unreviewed} needed no review.`} />
        <Metric label="On time" value={pct(c.onTime, c.withDueDate)} rule={`${c.onTime} of ${c.withDueDate} completed tasks that had a due date.`} />
        <Metric label="Actual vs estimate" value={effortRatio ? `${effortRatio.toFixed(2)}×` : "—"} rule={c.effort.tasks ? `${c.effort.actualHours} h tracked against ${c.effort.estimatedHours} h estimated, over ${c.effort.tasks} task(s) with both.` : "No completed task has both an estimate and tracked time."} />
        <Metric label="Work size" value={`${c.estimatedHours} h`} rule={`Estimated hours of completed tasks. By priority: ${TASK_PRIORITIES.map((p) => `${humanize(p)} ${c.byPriority[p]}`).join(", ")}.`} />
        <Metric label="Changes requested" value={data.quality.changesRequested} rule="Times a reviewer sent one of their tasks back in the range." />
        <Metric label="Reopened" value={data.quality.reopened} rule="Times one of their completed tasks was reopened in the range." />
        <Metric label="Helping others" value={data.collaborations} rule={`Completed tasks they collaborated on. Also ${data.tickets.completed} ticket(s) completed, ${data.tickets.approved} approved in review. ${data.quality.blockersReported} blocker(s) reported.`} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <Glass className="xl:col-span-2">
          <PanelHead eyebrow="Timeline" title="Contribution per week" description="Completed tasks (bars) and their tracked hours (line), per ISO week." />
          {!data.weekly.length ? <Empty title="Nothing completed in this range" /> : (
            <div className="h-64 p-4 text-muted-foreground">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.weekly}>
                  <XAxis dataKey="week" stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis yAxisId="n" allowDecimals={false} stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} width={28} />
                  <YAxis yAxisId="h" orientation="right" stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} width={34} />
                  <Tooltip {...CHART_TOOLTIP} />
                  <Bar yAxisId="n" dataKey="completed" name="Completed" fill="#a78bfa" radius={[6, 6, 0, 0]} />
                  <Line yAxisId="h" dataKey="hours" name="Hours" stroke="#34d399" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </Glass>
        <Glass>
          <PanelHead eyebrow="Assigned" title="Projects" />
          {!data.projects.length ? <Empty title="No project tasks" /> : (
            <ul className="divide-y divide-border">{data.projects.map((p) => (
              <li key={p.id}><Link href={`/pychard/projects/${p.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm hover:bg-foreground/[0.03]"><span className="truncate">{p.name}</span><span className="shrink-0 text-xs text-muted-foreground">{p.open} open · {p.completed} done</span></Link></li>
            ))}</ul>
          )}
        </Glass>
      </div>

      <Glass>
        <PanelHead eyebrow="History" title="Recent activity" description="Their own actions in the range, latest 30." />
        {!data.activity.length ? <Empty title="No activity in this range" /> : (
          <ol className="divide-y divide-border">{data.activity.map((a) => (
            <li key={a.id} className="px-5 py-2.5 text-sm"><span className="text-muted-foreground">{a.description}</span> <Link href={`/tasks/${a.entity.id}`} className="hover:text-primary">{a.entity.label}</Link><span className="block text-xs text-muted-foreground">{a.project?.name} · {formatDistanceToNow(new Date(a.createdAt), { addSuffix: true })}</span></li>
          ))}</ol>
        )}
      </Glass>
    </div>
  );
}
