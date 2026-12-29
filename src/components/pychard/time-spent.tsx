"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Clock, Timer } from "lucide-react";
import { fetcher, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { PychardTimeDTO } from "@/types/pychard";
import { CHART_TOOLTIP } from "./department-view";
import { keepRange, type PychardFilters } from "./filters";
import { Empty, Glass, PanelHead, Skeleton } from "./ui";

/** 3h 25m; under an hour, minutes only. */
export function hours(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h.toLocaleString()}h ${m % 60}m` : `${h.toLocaleString()}h`;
}
const decimalHours = (s: number) => Math.round((s / 3600) * 10) / 10;

type View = "project" | "department" | "employee" | "client";
type Row = { key: string; name: string; sub: string; seconds: number; color?: string; href?: string };

function Rows({ rows, total }: { rows: Row[]; total: number }) {
  if (!rows.length) return <Empty title="No time logged">Nobody tracked time here in this period.</Empty>;
  const max = Math.max(...rows.map((r) => r.seconds), 1);
  return (
    <ul className="max-h-[420px] divide-y divide-border overflow-y-auto">
      {rows.map((r) => {
        const body = (
          <>
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                {r.color ? <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} /> : null}
                <span className="truncate text-sm font-medium">{r.name}</span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{r.sub}</span>
            </span>
            <span className="h-1.5 self-center overflow-hidden rounded-full bg-foreground/[0.07]">
              <span className="block h-full rounded-full" style={{ width: `${(r.seconds / max) * 100}%`, background: r.color ?? "var(--py-blue)" }} />
            </span>
            <span className="text-right">
              <span className="py-num block text-sm font-semibold">{hours(r.seconds)}</span>
              <span className="text-[11px] text-muted-foreground">{total ? Math.round((r.seconds / total) * 100) : 0}%</span>
            </span>
          </>
        );
        const cls = "grid grid-cols-[minmax(0,1fr)_minmax(0,8rem)_4.5rem] items-center gap-4 px-5 py-3";
        return <li key={r.key}>{r.href ? <Link href={r.href} className={cn(cls, "hover:bg-foreground/[0.03]")}>{body}</Link> : <div className={cls}>{body}</div>}</li>;
      })}
    </ul>
  );
}

const TREND_LABEL = { day: "Per day", week: "Per week", month: "Per month" };

/**
 * Hours spent, from the work timer and hand-typed time entries on tasks and tickets, grouped by project,
 * department, employee and client. Uses the dashboard filters; "All time" ignores the dates.
 */
export function TimeSpentPanel({ filters }: { filters: PychardFilters }) {
  const [period, setPeriod] = useState<"range" | "all">("range");
  const [view, setView] = useState<View>("project");
  const { data, error } = useSWR<PychardTimeDTO>(`/api/pychard/time${qs({ ...filters, period })}`, fetcher, { keepPreviousData: true });
  if (error) return null;

  const range = keepRange(filters);
  const rows: Row[] = !data ? [] : view === "project"
    ? data.byProject.map((p) => ({ key: p.id, name: p.name, sub: [p.code, p.client, `${p.people} people`].filter(Boolean).join(" · "), seconds: p.seconds, href: `/pychard/projects/${p.id}` }))
    : view === "department"
      ? data.byDepartment.map((d) => ({ key: d.id ?? "none", name: d.name, sub: `${d.people} people`, seconds: d.seconds, color: d.color, href: d.id ? `/pychard/departments/${d.id}${range}` : undefined }))
      : view === "employee"
        ? [
            ...data.byEmployee.map((e) => ({ key: e.user.id, name: e.user.name, sub: [e.department, `${e.projects} project(s)`].filter(Boolean).join(" · "), seconds: e.seconds, href: `/pychard/people/${e.user.id}${range}` })),
            ...(data.othersSeconds ? [{ key: "others", name: "Other people", sub: "Individual hours need the contributions permission", seconds: data.othersSeconds }] : []),
          ]
        : data.byClient.map((c) => ({ key: c.id ?? c.name, name: c.name, sub: `${c.projects} project(s)`, seconds: c.seconds }));

  const kinds = data ? [
    { label: "One-time tasks", seconds: data.byKind.oneTime, color: "var(--py-active)" },
    { label: "Monthly recurring", seconds: data.byKind.monthly, color: "var(--py-done)" },
    { label: "Quick work", seconds: data.byKind.quick, color: "var(--py-late)" },
    { label: "Tickets", seconds: data.byKind.tickets, color: "var(--py-blocked)" },
  ] : [];

  return (
    <Glass>
      <PanelHead
        eyebrow="Working hours"
        title="Time spent"
        description={`From the task and ticket timers plus hand-added time entries. ${period === "all" ? "Every session ever logged" : data ? `Sessions started ${data.range.from} to ${data.range.to}` : ""}; a timer running now counts up to this moment.`}
        action={
          <div role="radiogroup" aria-label="Period" className="inline-flex shrink-0 rounded-lg border border-border p-0.5 text-xs">
            {(["range", "all"] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={period === p} onClick={() => setPeriod(p)} className={cn("rounded-md px-2.5 py-1", period === p ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                {p === "range" ? "Date range" : "All time"}
              </button>
            ))}
          </div>
        }
      />
      {!data ? <div className="p-5"><Skeleton className="h-56" /></div> : (
        <div className="grid xl:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="space-y-5 border-b border-border p-5 xl:border-r xl:border-b-0">
            <div className="flex items-center gap-4">
              <span className="flex size-12 items-center justify-center rounded-xl bg-primary/15 text-primary"><Clock className="size-6" /></span>
              <div>
                <p className="py-eyebrow">Total hours</p>
                <p className="py-num text-3xl font-semibold">{hours(data.totalSeconds)}</p>
                <p className="text-xs text-muted-foreground">{decimalHours(data.totalSeconds)} h · {data.people} people · {data.entries} sessions</p>
              </div>
            </div>
            {data.runningNow ? <p className="flex items-center gap-1.5 text-xs text-[color:var(--py-done)]"><Timer className="size-3.5" /> {data.runningNow} timer(s) running now</p> : null}
            <div className="space-y-2">
              <p className="py-eyebrow">By type of work</p>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-foreground/[0.07]" aria-hidden>
                {kinds.map((k) => data.totalSeconds ? <span key={k.label} style={{ width: `${(k.seconds / data.totalSeconds) * 100}%`, background: k.color }} /> : null)}
              </div>
              {kinds.map((k) => (
                <p key={k.label} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="size-2 rounded-full" style={{ background: k.color }} />{k.label}<span className="py-num ml-auto text-foreground">{hours(k.seconds)}</span>
                </p>
              ))}
            </div>
            <div>
              <p className="py-eyebrow">{TREND_LABEL[data.trend.unit]}</p>
              {!data.trend.points.length ? <p className="mt-2 text-xs text-muted-foreground">No sessions in this period.</p> : (
                <div className="mt-2 h-36 text-muted-foreground">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.trend.points.map((p) => ({ bucket: p.bucket, hours: decimalHours(p.seconds) }))}>
                      <XAxis dataKey="bucket" stroke="currentColor" fontSize={10} tickLine={false} axisLine={false} minTickGap={16} />
                      <YAxis stroke="currentColor" fontSize={10} tickLine={false} axisLine={false} width={30} />
                      <Tooltip {...CHART_TOOLTIP} formatter={(v) => [`${v} h`, "Hours"]} />
                      <Bar dataKey="hours" fill="var(--py-blue)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
          <div className="min-w-0">
            <div role="tablist" aria-label="Group hours by" className="flex gap-1 overflow-x-auto border-b border-border px-4 pt-3">
              {([["project", "Project-wise"], ["department", "Department-wise"], ["employee", "Employee-wise"], ["client", "Client-wise"]] as const).map(([v, label]) => (
                <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={cn("-mb-px border-b-2 px-3 pb-2.5 text-sm whitespace-nowrap", view === v ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                  {label}
                </button>
              ))}
            </div>
            <Rows rows={rows} total={data.totalSeconds} />
          </div>
        </div>
      )}
    </Glass>
  );
}
