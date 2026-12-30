"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { addDays, addMonths, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { AlertCircle, CalendarDays, CheckSquare, ChevronLeft, ChevronRight, Megaphone, PartyPopper, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDay } from "@/lib/dates";
import { fetcher, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { AgendaItemDTO } from "@/types/agenda";
import type { HolidayDTO } from "@/types/dto";
import { OPEN_CALENDAR_EVENT } from "./events";

const key = (d: Date) => format(d, "yyyy-MM-dd");

/** Like Teams calendar events: a coloured bar per kind of work. */
export const KIND = {
  post: { label: "Post", icon: Megaphone, bar: "bg-primary", tint: "bg-brand-soft text-primary" },
  task: { label: "Task", icon: CheckSquare, bar: "bg-teal-600", tint: "bg-teal-50 text-teal-700" },
  ticket: { label: "Ticket", icon: Ticket, bar: "bg-orange-500", tint: "bg-orange-50 text-orange-700" },
} as const;


/** Title-bar calendar: a month at a glance with the signed-in person's own posts, tasks and tickets. */
export function CalendarMenu() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [today, setToday] = useState("");
  const [selected, setSelected] = useState("");
  const [month, setMonth] = useState<Date | null>(null);

  // The day comes from the viewer's clock, so only after hydration.
  useEffect(() => {
    const t = key(new Date());
    // eslint-disable-next-line react-hooks/set-state-in-effect -- needs the browser's date
    setToday(t); setSelected(t); setMonth(startOfMonth(new Date()));
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close after navigating
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_CALENDAR_EVENT, show);
    return () => window.removeEventListener(OPEN_CALENDAR_EVENT, show);
  }, []);

  const from = month ? key(startOfWeek(month, { weekStartsOn: 1 })) : "";
  const to = month ? key(endOfWeek(endOfMonth(month), { weekStartsOn: 1 })) : "";
  const { data, isLoading } = useSWR<AgendaItemDTO[]>(from ? `/api/me/agenda${qs({ from, to })}` : null, fetcher, { refreshInterval: 60_000, keepPreviousData: true });
  // Today's count for the badge, whichever month is on screen.
  const { data: todays } = useSWR<AgendaItemDTO[]>(today ? `/api/me/agenda${qs({ from: today, to: today })}` : null, fetcher, { refreshInterval: 60_000 });
  const dueToday = todays?.length ?? 0;
  // Company holidays (shared calendar), shown on the same days.
  const { data: holidays } = useSWR<HolidayDTO[]>(from ? `/api/holidays${qs({ from, to })}` : null, fetcher, { revalidateOnFocus: false, keepPreviousData: true });

  if (!month) return null;
  const days: Date[] = [];
  for (let d = startOfWeek(month, { weekStartsOn: 1 }), end = endOfWeek(endOfMonth(month), { weekStartsOn: 1 }); d <= end; d = addDays(d, 1)) days.push(d);
  const byDay = new Map<string, AgendaItemDTO[]>();
  for (const i of data ?? []) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  const list = byDay.get(selected) ?? [];
  const holidaysOn = new Map<string, HolidayDTO[]>();
  for (const h of holidays ?? []) holidaysOn.set(h.date, [...(holidaysOn.get(h.date) ?? []), h]);
  const selectedHolidays = holidaysOn.get(selected) ?? [];
  const goToday = () => { setSelected(today); setMonth(startOfMonth(new Date())); };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" className="relative hover:bg-background/70 hover:text-primary aria-expanded:bg-background/70 aria-expanded:text-primary" aria-label={`Calendar${dueToday ? ` (${dueToday} due today)` : ""}`}>
              <CalendarDays className="size-5 stroke-[1.75]" />
              {dueToday ? (
                <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground ring-2 ring-shell">{dueToday > 9 ? "9+" : dueToday}</span>
              ) : null}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Calendar (Alt+Shift+C)</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" sideOffset={6} className="w-[min(96vw,680px)] p-0 shadow-flyout">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <p className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="size-4 text-primary" /> My calendar</p>
          <Button variant="outline" size="sm" onClick={goToday}>Today</Button>
        </div>
        <div className="grid sm:grid-cols-[264px_1fr]">
          {/* Month at a glance */}
          <div className="border-b p-3 sm:border-r sm:border-b-0">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-semibold">{format(month, "MMMM yyyy")}</p>
              <div className="flex">
                <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft /></Button>
                <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight /></Button>
              </div>
            </div>
            <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted-foreground">
              {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className="py-1">{d}</span>)}
            </div>
            <div className="grid grid-cols-7 gap-y-0.5">
              {days.map((d) => {
                const k = key(d);
                const items = byDay.get(k) ?? [];
                const overdue = items.length > 0 && k < today;
                const hol = holidaysOn.get(k) ?? [];
                const closed = hol.some((h) => h.officeClosed);
                return (
                  <button key={k} type="button" onClick={() => setSelected(k)} aria-pressed={selected === k}
                    aria-label={`${format(d, "d MMMM")}${hol.length ? `, ${hol.map((h) => h.name).join(", ")}` : ""}${items.length ? `: ${items.length} due${overdue ? ", overdue" : ""}` : ""}`}
                    title={hol.length ? hol.map((h) => `${h.name}${h.officeClosed ? " (office closed)" : ""}`).join("\n") : undefined}
                    className={cn("relative mx-auto flex size-8 flex-col items-center justify-center rounded-full text-xs tabular transition-colors hover:bg-muted",
                      !isSameMonth(d, month) && "text-muted-foreground/60",
                      closed && k !== today && "bg-red-50 font-semibold text-red-700 ring-1 ring-red-200 dark:bg-red-950/40 dark:text-red-300",
                      !closed && hol.length > 0 && k !== today && "font-semibold text-amber-700",
                      k === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
                      selected === k && k !== today && "bg-accent font-semibold text-accent-foreground ring-1 ring-primary/40")}>
                    {format(d, "d")}
                    {items.length ? <span className={cn("absolute bottom-0.5 size-1 rounded-full", k === today ? "bg-primary-foreground" : overdue ? "bg-destructive" : "bg-primary")} /> : null}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {Object.values(KIND).map((k) => <span key={k.label} className="flex items-center gap-1"><span className={cn("h-2.5 w-1 rounded-full", k.bar)} />{k.label}s</span>)}
              <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-destructive" />Overdue</span>
              <Link href="/holidays" className="flex items-center gap-1 hover:text-foreground"><span className="size-2.5 rounded-sm bg-red-50 ring-1 ring-red-200" />Holiday</Link>
            </div>
          </div>

          {/* The chosen day */}
          <div className="flex max-h-[min(60dvh,420px)] min-h-56 flex-col">
            <p className="px-4 pt-3 pb-2 text-sm font-semibold">
              {selected === today ? "Today" : formatDay(selected, "EEEE")}<span className="font-normal text-muted-foreground"> · {formatDay(selected, "d MMMM")}</span>
            </p>
            <div className="flex-1 space-y-1.5 overflow-y-auto px-3 pb-3 scrollbar-thin">
              {selectedHolidays.map((h) => (
                <Link key={h.id} href="/holidays" className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-sm", h.officeClosed ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200" : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200")}>
                  <PartyPopper className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate font-medium">{h.name}</span>
                  <span className="shrink-0 text-xs">{h.officeClosed ? "Office closed" : "Office open"}</span>
                </Link>
              ))}
              {isLoading && !data ? (
                Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-14 rounded-md" />)
              ) : list.length ? (
                list.map((i) => <AgendaRow key={`${i.kind}-${i.id}`} item={i} overdue={i.date < today} />)
              ) : (
                selectedHolidays.length ? null : <div className="flex h-full flex-col items-center justify-center gap-1 py-8 text-center">
                  <CalendarDays className="size-8 text-muted-foreground/50" />
                  <p className="text-sm font-medium">Nothing due{selected === today ? " today" : ""}</p>
                  <p className="text-xs text-muted-foreground">Your posts, tasks and tickets show here on their due day.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function AgendaRow({ item, overdue }: { item: AgendaItemDTO; overdue: boolean }) {
  const k = KIND[item.kind];
  return (
    <Link href={item.href} className="group flex items-stretch gap-2.5 rounded-md bg-card p-2 pl-0 shadow-card transition-shadow hover:shadow-flyout">
      <span aria-hidden className={cn("w-1 shrink-0 rounded-r-full", k.bar)} />
      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", k.tint)}><k.icon className="size-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold group-hover:text-primary">{item.title}</span>
          {item.important ? <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-label="Important" /> : null}
        </span>
        <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {item.time ? <span className="tabular">{item.time}</span> : null}
          {item.number ? <span className="font-mono">{item.number}</span> : <span>{k.label}</span>}
          {item.project ? <span className="truncate">· {item.project.name}</span> : null}
          {overdue ? <span className="font-semibold text-destructive">· Overdue</span> : null}
        </span>
      </span>
    </Link>
  );
}

