"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { addDays, addMonths, differenceInCalendarDays, endOfMonth, endOfWeek, format, formatDistanceToNow, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { AlarmClock, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, Hourglass, ListTodo, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PriorityBadge, TaskStatusBadge, TicketStatusBadge } from "@/components/shared/badges";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { AgendaRow, KIND } from "@/components/layout/calendar-menu";
import type { TaskPriority, TaskStatus, TicketStatus } from "@/lib/constants";
import { day, formatDay } from "@/lib/dates";
import { fetcher, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { AgendaItemDTO, MyWorkDTO, WorkItemDTO } from "@/types/agenda";

const key = (d: Date) => format(d, "yyyy-MM-dd");
type Kind = "all" | "task" | "ticket";

/** How urgent an open item is, from its due date. */
function dueState(item: WorkItemDTO, today: string): { tone: "overdue" | "soon" | "later" | "none"; label: string } {
  if (!item.dueDate) return { tone: "none", label: "No due date" };
  const days = differenceInCalendarDays(day(item.dueDate), day(today));
  if (days < 0) return { tone: "overdue", label: `Overdue · ${-days} day${days === -1 ? "" : "s"}` };
  if (days === 0) return { tone: "soon", label: "Due today" };
  if (days === 1) return { tone: "soon", label: "Due tomorrow" };
  if (days <= 3) return { tone: "soon", label: `Due in ${days} days` };
  return { tone: "later", label: `Due ${formatDay(item.dueDate, "d MMM")}` };
}

const DUE_CHIP = {
  overdue: "bg-destructive text-white",
  soon: "bg-amber-100 text-amber-900",
  later: "bg-muted text-foreground",
  none: "bg-muted text-muted-foreground",
} as const;

/**
 * "My work" on the signed-in person's own profile, laid out like a Teams app: a summary strip, then pivots for
 * what is pending (overdue highlighted), what is done, and a month calendar. `about` is the profile's own details.
 */
export function MyWork({ about }: { about: React.ReactNode }) {
  const [today, setToday] = useState("");
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the day comes from the viewer's clock
  useEffect(() => setToday(key(new Date())), []);
  const { data, error, isLoading, mutate } = useSWR<MyWorkDTO>(today ? `/api/me/work${qs({ today })}` : null, fetcher, { refreshInterval: 60_000 });
  const [tab, setTab] = useState("pending");

  const s = data?.summary;
  const pending = (s?.tasks.pending ?? 0) + (s?.tickets.pending ?? 0);
  const overdue = (s?.tasks.overdue ?? 0) + (s?.tickets.overdue ?? 0);
  const done = (s?.tasks.done ?? 0) + (s?.tickets.done ?? 0);
  const total = pending + done;
  const dueSoon = data && today ? data.pending.filter((i) => dueState(i, today).tone === "soon").length : 0;

  return (
    <div className="space-y-5">
      {/* Summary strip */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryTile icon={ListTodo} label="Pending" value={pending} loading={!data} detail={`${s?.tasks.pending ?? 0} tasks · ${s?.tickets.pending ?? 0} tickets`} onClick={() => setTab("pending")} tint="bg-brand-soft text-primary" />
        <SummaryTile icon={AlarmClock} label="Overdue" value={overdue} loading={!data} detail={overdue ? "Needs your attention" : "Nothing late"} onClick={() => setTab("pending")}
          tint="bg-red-50 text-destructive" alert={overdue > 0} />
        <SummaryTile icon={Hourglass} label="Due in the next 3 days" value={dueSoon} loading={!data} detail="Including today" onClick={() => setTab("pending")} tint="bg-amber-50 text-amber-700" />
        <SummaryTile icon={CheckCircle2} label="Done" value={done} loading={!data} onClick={() => setTab("done")} tint="bg-emerald-50 text-emerald-700"
          detail={total ? <span className="flex items-center gap-2"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${Math.round((done / total) * 100)}%` }} /></span>{Math.round((done / total) * 100)}% complete</span> : "Nothing finished yet"} />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="border-b">
          <TabsList aria-label="My work">
            <TabsTrigger value="pending">Pending{data ? <Count n={pending} alert={overdue > 0} /> : null}</TabsTrigger>
            <TabsTrigger value="done">Done{data ? <Count n={done} /> : null}</TabsTrigger>
            <TabsTrigger value="calendar">Calendar</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="pending">
          {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : isLoading || !data ? <ListSkeleton /> : (
            <WorkList items={data.pending} today={today} empty={<EmptyState icon={CheckCircle2} title="You're all caught up" description="No open tasks or tickets on your plate." className="py-12" />} />
          )}
        </TabsContent>
        <TabsContent value="done">
          {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : isLoading || !data ? <ListSkeleton /> : (
            <WorkList items={data.done} today={today} doneList empty={<EmptyState icon={CircleDashed} title="Nothing finished yet" description="Completed tasks and tickets will appear here." className="py-12" />} />
          )}
        </TabsContent>
        <TabsContent value="calendar">{today ? <MonthCalendar today={today} /> : null}</TabsContent>
        <TabsContent value="about">{about}</TabsContent>
      </Tabs>
    </div>
  );
}

function Count({ n, alert = false }: { n: number; alert?: boolean }) {
  return <span className={cn("ml-1 rounded-full px-1.5 py-px text-[11px] font-semibold tabular", alert ? "bg-destructive text-white" : "bg-muted text-muted-foreground")}>{n}</span>;
}

function SummaryTile({ icon: Icon, label, value, detail, tint, alert = false, loading, onClick }: {
  icon: typeof ListTodo; label: string; value: number; detail?: React.ReactNode; tint: string; alert?: boolean; loading: boolean; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick}
      className={cn("flex items-start gap-3 rounded-lg bg-card p-4 text-left shadow-card transition-shadow outline-none hover:shadow-flyout focus-visible:ring-2 focus-visible:ring-ring", alert && "ring-1 ring-destructive/40")}>
      <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-md", tint)}><Icon className="size-5" /></span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-xs font-semibold text-muted-foreground">{label}</span>
        {loading ? <Skeleton className="h-7 w-10" /> : <span className={cn("block text-2xl font-semibold tabular", alert && "text-destructive")}>{value}</span>}
        {detail ? <span className="block text-xs text-muted-foreground">{detail}</span> : null}
      </span>
    </button>
  );
}

function ListSkeleton() {
  return <div className="space-y-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-16 rounded-lg" />)}</div>;
}

/** Tasks and tickets as a Teams-style list, with a filter and the urgent ones tinted. */
function WorkList({ items, today, doneList = false, empty }: { items: WorkItemDTO[]; today: string; doneList?: boolean; empty: React.ReactNode }) {
  const [kind, setKind] = useState<Kind>("all");
  const shown = items.filter((i) => kind === "all" || i.kind === kind);
  const counts = { all: items.length, task: items.filter((i) => i.kind === "task").length, ticket: items.filter((i) => i.kind === "ticket").length };
  if (!items.length) return <div className="rounded-lg bg-card shadow-card">{empty}</div>;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {(["all", "task", "ticket"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition-colors", kind === k ? "border-primary bg-brand-soft text-primary" : "border-input bg-card text-muted-foreground hover:bg-muted")}>
            {k === "all" ? "All" : k === "task" ? "Tasks" : "Tickets"} <span className="tabular">{counts[k]}</span>
          </button>
        ))}
      </div>
      <ul className="overflow-hidden rounded-lg bg-card shadow-card">
        {shown.map((i) => <WorkRow key={`${i.kind}-${i.id}`} item={i} today={today} done={doneList} />)}
        {!shown.length ? <li className="px-4 py-8 text-center text-sm text-muted-foreground">No {kind === "task" ? "tasks" : "tickets"} here.</li> : null}
      </ul>
    </div>
  );
}

function WorkRow({ item, today, done }: { item: WorkItemDTO; today: string; done: boolean }) {
  const k = KIND[item.kind];
  const due = dueState(item, today);
  const urgent = !done && due.tone === "overdue";
  const soon = !done && due.tone === "soon";
  return (
    <li className={cn("border-b last:border-b-0", urgent && "bg-red-50/70", soon && "bg-amber-50/60")}>
      <Link href={item.href} className="group flex items-center gap-3 py-3 pr-4 transition-colors hover:bg-accent/50">
        <span aria-hidden className={cn("w-1 self-stretch rounded-r-full", urgent ? "bg-destructive" : soon ? "bg-amber-500" : done ? "bg-emerald-600" : k.bar)} />
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md", done ? "bg-emerald-50 text-emerald-700" : k.tint)}>
          {done ? <CheckCircle2 className="size-4.5" /> : <k.icon className="size-4.5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-sm font-semibold group-hover:text-primary", done && "text-muted-foreground")}>{item.title}</span>
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span className="font-mono">{item.number}</span>
            {item.project ? <span className="truncate">· {item.project.name}{item.project.closed ? " (closed)" : ""}</span> : null}
            <span className="flex items-center gap-0.5">· <UserRound className="size-3" />{item.role}</span>
          </span>
        </span>
        <span className="hidden shrink-0 items-center gap-2 md:flex">
          {!done && (item.priority === "HIGH" || item.priority === "URGENT") ? <PriorityBadge priority={item.priority as TaskPriority} /> : null}
          {item.kind === "task" ? <TaskStatusBadge status={item.status as TaskStatus} /> : <TicketStatusBadge status={item.status as TicketStatus} />}
        </span>
        <span className={cn("shrink-0 rounded-md px-2 py-1 text-xs font-semibold whitespace-nowrap", done ? "bg-emerald-50 text-emerald-800" : DUE_CHIP[due.tone])}>
          {done ? (item.completedAt ? `Done ${formatDistanceToNow(new Date(item.completedAt), { addSuffix: true })}` : "Done") : due.label}
        </span>
      </Link>
    </li>
  );
}

/** A Teams-style month view of the person's open posts, tasks and tickets. Work of closed projects is not shown. */
function MonthCalendar({ today }: { today: string }) {
  const [month, setMonth] = useState(() => startOfMonth(day(today)));
  const [selected, setSelected] = useState(today);
  const from = key(startOfWeek(month, { weekStartsOn: 1 }));
  const to = key(endOfWeek(endOfMonth(month), { weekStartsOn: 1 }));
  const { data, error, mutate } = useSWR<AgendaItemDTO[]>(`/api/me/agenda${qs({ from, to })}`, fetcher, { keepPreviousData: true, refreshInterval: 60_000 });

  const days: Date[] = [];
  for (let d = startOfWeek(month, { weekStartsOn: 1 }), end = endOfWeek(endOfMonth(month), { weekStartsOn: 1 }); d <= end; d = addDays(d, 1)) days.push(d);
  const byDay = new Map<string, AgendaItemDTO[]>();
  for (const i of data ?? []) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  const list = byDay.get(selected) ?? [];
  if (error) return <ErrorState message={error.message} onRetry={() => mutate()} />;

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
      <div className="overflow-hidden rounded-lg bg-card shadow-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <Button variant="outline" size="sm" onClick={() => { setMonth(startOfMonth(day(today))); setSelected(today); }}>Today</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></Button>
          <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></Button>
          <p className="text-base font-semibold">{format(month, "MMMM yyyy")}</p>
          <div className="ml-auto flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {Object.values(KIND).map((k) => <span key={k.label} className="flex items-center gap-1"><span className={cn("h-3 w-1 rounded-full", k.bar)} />{k.label}s</span>)}
            <span className="flex items-center gap-1"><span className="h-3 w-1 rounded-full bg-destructive" />Overdue</span>
          </div>
        </div>
        <div className="grid grid-cols-7 border-b text-center text-xs font-semibold text-muted-foreground">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="py-1.5">{d}</span>)}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const k = key(d);
            const items = byDay.get(k) ?? [];
            const late = k < today;
            return (
              <button key={k} type="button" onClick={() => setSelected(k)} aria-pressed={selected === k}
                aria-label={`${format(d, "d MMMM")}: ${items.length} due`}
                className={cn("flex min-h-20 flex-col gap-1 border-r border-b p-1.5 text-left transition-colors hover:bg-muted/50 sm:min-h-24 [&:nth-child(7n)]:border-r-0",
                  !isSameMonth(d, month) && "bg-muted/30 text-muted-foreground",
                  selected === k && "bg-accent/60 ring-2 ring-primary ring-inset")}>
                <span className={cn("flex size-6 items-center justify-center rounded-full text-xs tabular", k === today && "bg-primary font-semibold text-primary-foreground")}>{format(d, "d")}</span>
                {items.slice(0, 2).map((i) => (
                  <span key={`${i.kind}-${i.id}`} className={cn("flex items-center gap-1 truncate rounded-sm py-0.5 pr-1 text-[11px] font-medium", late ? "bg-red-50 text-red-800" : KIND[i.kind].tint)}>
                    <span className={cn("h-3 w-0.5 shrink-0 rounded-full", late ? "bg-destructive" : KIND[i.kind].bar)} />
                    <span className="truncate">{i.title}</span>
                  </span>
                ))}
                {items.length > 2 ? <span className="px-1 text-[11px] font-semibold text-muted-foreground">+{items.length - 2} more</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-lg bg-card shadow-card">
        <p className="border-b px-4 py-3 text-sm font-semibold">
          {selected === today ? "Today" : formatDay(selected, "EEEE")}<span className="font-normal text-muted-foreground"> · {formatDay(selected, "d MMMM yyyy")}</span>
        </p>
        <div className="space-y-1.5 p-3">
          {!data ? Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-14 rounded-md" />) : list.length ? (
            list.map((i) => <AgendaRow key={`${i.kind}-${i.id}`} item={i} overdue={i.date < today} />)
          ) : (
            <EmptyState icon={CalendarDays} title="Nothing due" description="Work of closed projects leaves the calendar." className="py-8" />
          )}
        </div>
      </div>
    </div>
  );
}
