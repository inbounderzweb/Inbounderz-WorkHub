"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowLeft } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetcher } from "@/lib/http";
import type { PychardDepartmentDTO } from "@/types/pychard";
import { ExportMenu } from "./dashboard";
import { FilterBar, keepRange, usePychardFilters } from "./filters";
import { LiveBadge, usePychardLive } from "./use-live";
import { Empty, ErrorBox, Glass, Kpi, PanelHead, ProgressBar, Ring, shortDay, Skeleton } from "./ui";
import { ThemeToggle } from "./theme";

/** Follows the Pychard light/dark theme: CSS variables in the inline style, currentColor for SVG attributes. */
export const CHART_TOOLTIP = { contentStyle: { background: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12 }, cursor: { fill: "currentColor", fillOpacity: 0.05 } };

export function PychardDepartmentView({ id }: { id: string }) {
  const { filters, query } = usePychardFilters();
  const live = usePychardLive();
  const { data, error, mutate } = useSWR<PychardDepartmentDTO>(`/api/pychard/departments/${id}${query}`, fetcher, { keepPreviousData: true });

  if (error) return <ErrorBox error={error} onRetry={() => mutate()} />;
  if (!data) return <div className="space-y-4"><Skeleton className="h-28" /><Skeleton className="h-80" /></div>;
  const d = data.department;

  return (
    <div className="space-y-6">
      <Link href={`/pychard${keepRange(filters)}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Pychard overview</Link>
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="py-eyebrow">Department</p>
          <h1 className="mt-1 flex items-center gap-3 text-3xl font-semibold tracking-tight"><span className="size-3 rounded-full" style={{ background: d.color }} />{d.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{d.head ? `Head: ${d.head.name} · ` : ""}Work in projects you can see. Date figures cover {data.range.from} to {data.range.to}.</p>
        </div>
        <div className="flex items-center gap-2"><LiveBadge state={live} /><ThemeToggle /><ExportMenu can={data.can} filters={{ ...filters, department: id }} /></div>
      </header>
      <Glass as="div" className="px-5 py-4"><FilterBar show={["from", "to", "status"]} /></Glass>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Glass as="div" className="flex items-center gap-4 px-5 py-4 sm:col-span-2 xl:col-span-1"><Ring percent={data.progress.percent} size={84} stroke={7} /><p className="text-xs text-muted-foreground">Completion across all of the department&apos;s tasks</p></Glass>
        <Kpi label="Assigned tasks" value={data.progress.total - data.progress.cancelled} tone="blue" />
        <Kpi label="In progress" value={data.progress.inProgress} tone="violet" hint={`${data.progress.pending} pending`} />
        <Kpi label="Blocked" value={data.progress.blocked} tone="amber" hint={`${data.progress.overdue} overdue`} />
        <Kpi label="Completed in range" value={data.completedInRange} tone="green" />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Glass className="xl:col-span-2">
          <PanelHead eyebrow="Contribution history" title="Completed per week" description="Tasks of this department completed in each ISO week of the range." />
          {!data.weekly.length ? <Empty title="Nothing completed in this range" /> : (
            <div className="h-64 p-4 text-muted-foreground">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.weekly}>
                  <XAxis dataKey="week" stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} stroke="currentColor" fontSize={11} tickLine={false} axisLine={false} width={28} />
                  <Tooltip {...CHART_TOOLTIP} />
                  <Bar dataKey="completed" name="Completed" fill={d.color} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Glass>
        <Glass>
          <PanelHead eyebrow="Next 14 days" title="Upcoming deadlines" />
          {!data.deadlines.length ? <Empty title="Nothing due soon" /> : (
            <ul className="divide-y divide-border">{data.deadlines.map((x) => (
              <li key={x.id}><Link href={`/tasks/${x.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-foreground/[0.03]"><span className="min-w-0 flex-1 truncate">{x.title}<span className="block text-xs text-muted-foreground">{x.owner?.name ?? "Unassigned"}</span></span><span className="text-xs text-muted-foreground">{shortDay(x.due)}</span></Link></li>
            ))}</ul>
          )}
        </Glass>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Glass>
          <PanelHead eyebrow="Workflow" title="By project" />
          {!data.byProject.length ? <Empty title="No project work" /> : (
            <ul className="divide-y divide-border">{data.byProject.map((p) => (
              <li key={p.id}><Link href={`/pychard/projects/${p.id}`} className="grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-4 px-5 py-3 hover:bg-foreground/[0.03]"><span className="truncate text-sm">{p.name}<span className="ml-2 text-xs text-muted-foreground">{p.code}</span></span><span className="space-y-1"><ProgressBar p={p.progress} /><span className="block text-[11px] text-muted-foreground">{p.progress.completed}/{p.progress.total - p.progress.cancelled} · {p.progress.percent}%</span></span></Link></li>
            ))}</ul>
          )}
        </Glass>
        <Glass>
          <PanelHead eyebrow="People" title="Employee contributions" description="Open and overdue now; completed and on time within the range." />
          {!data.can.contributions ? <Empty title="Individual figures aren't part of your access" /> : !data.people.length ? <Empty title="No active employees" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-[11px] text-muted-foreground"><th className="px-5 py-2 font-medium">Employee</th><th className="px-2 py-2 text-right font-medium">Open</th><th className="px-2 py-2 text-right font-medium">Overdue</th><th className="px-2 py-2 text-right font-medium">Done</th><th className="px-5 py-2 text-right font-medium">On time</th></tr></thead>
                <tbody className="divide-y divide-border">{data.people.map((p) => (
                  <tr key={p.user.id} className="hover:bg-foreground/[0.03]">
                    <td className="px-5 py-2.5"><Link href={`/pychard/people/${p.user.id}${keepRange(filters)}`} className="hover:text-primary">{p.user.name}</Link><span className="block text-xs text-muted-foreground">{p.user.designation}</span></td>
                    <td className="py-num px-2 text-right">{p.open}</td>
                    <td className="py-num px-2 text-right" style={{ color: p.overdue ? "var(--py-late)" : undefined }}>{p.overdue}</td>
                    <td className="py-num px-2 text-right">{p.completedInRange}</td>
                    <td className="py-num px-5 text-right text-muted-foreground">{p.withDueDate ? `${p.onTime}/${p.withDueDate}` : "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Glass>
      </div>
    </div>
  );
}
