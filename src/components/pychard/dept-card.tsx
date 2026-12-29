"use client";

import { differenceInCalendarDays } from "date-fns";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskStatus } from "@/lib/constants";
import type { PychardDeptDetail, PychardPendingKind, PychardProjectDepartment, WorkerStatus } from "@/types/pychard";
import { day, Ring } from "./ui";

const LABEL: Record<WorkerStatus, string> = { WORKING: "Working", BLOCKED: "Blocked", WAITING: "Waiting to start", DONE: "All done" };
const DOT: Record<WorkerStatus, string> = { WORKING: "#34d399", BLOCKED: "#fbbf24", WAITING: "#94a3b8", DONE: "#60a5fa" };
const SKIN = ["#f1c9a5", "#e0ac82", "#c68a62", "#a96b47", "#7d4c33"];
const HAIR = ["#2b1d14", "#4a3020", "#7a4a25", "#c7903d", "#1f2937", "#a23b2a"];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The same cartoon face as in the 3D view (same colours from the same person id), as a tiny SVG. */
export function CartoonFace({ id, shirt, size = 32 }: { id: string; shirt: string; size?: number }) {
  const seed = hash(id);
  const skin = SKIN[seed % SKIN.length];
  const hair = HAIR[(seed >> 3) % HAIR.length];
  const style = (seed >> 6) % 3;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden className="shrink-0 rounded-full" style={{ background: `color-mix(in oklch, ${shirt} 30%, var(--background))` }}>
      <path d="M6 40c0-9 6-13 14-13s14 4 14 13z" fill={shirt} />
      <circle cx="20" cy="18" r="9" fill={skin} />
      {style === 1 ? <circle cx="20" cy="7" r="3.6" fill={hair} /> : null}
      {style === 2 ? <><circle cx="10.6" cy="17" r="3" fill={hair} /><circle cx="29.4" cy="17" r="3" fill={hair} /></> : null}
      <path d="M10.6 17a9.4 9.4 0 0 1 18.8 0c-3-3.2-6.6-4.4-9.4-4.4S13.6 13.8 10.6 17z" fill={hair} />
      <circle cx="16.6" cy="19" r="1.3" fill="#111827" />
      <circle cx="23.4" cy="19" r="1.3" fill="#111827" />
      <path d="M17 22.6q3 2.6 6 0" stroke="#111827" strokeWidth="1.1" fill="none" strokeLinecap="round" />
    </svg>
  );
}

const STATUS_META: Record<TaskStatus, { label: string; color: string }> = {
  COMPLETED: { label: "Completed", color: "var(--py-done)" },
  IN_PROGRESS: { label: "In progress", color: "var(--py-active)" },
  IN_REVIEW: { label: "In review", color: "#c084fc" },
  CHANGES_REQUESTED: { label: "Changes requested", color: "#f472b6" },
  TODO: { label: "To do", color: "#94a3b8" },
  BACKLOG: { label: "Backlog", color: "#64748b" },
  ON_HOLD: { label: "On hold", color: "var(--py-blocked)" },
  CANCELLED: { label: "Cancelled", color: "#475569" },
};
const STATUS_ORDER: TaskStatus[] = ["COMPLETED", "IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED", "TODO", "BACKLOG", "ON_HOLD", "CANCELLED"];
const PENDING_TONE: Partial<Record<PychardPendingKind, string>> = { BLOCKED: "var(--py-blocked)", OVERDUE: "var(--py-late)", CHANGES_REQUESTED: "#f472b6", IN_REVIEW: "#c084fc", WORK_APPROVAL: "#c084fc" };
const PLANNED_FROM = { ASSIGNMENT: "from the assignment", PLAN: "from the work plan", TASKS: "from the tasks" } as const;

/** "12 h 05 m", "45 m", "0 m". */
function hours(seconds: number): string {
  const m = Math.round(Math.max(0, seconds) / 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} m` : `${m} m`;
}
const hrs = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} h`;

/** "in 3 days", "today", "2 days ago". */
function rel(iso: string | null, now: number): string {
  if (!iso) return "";
  const d = differenceInCalendarDays(new Date(iso), now);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  return d > 0 ? `in ${d} days` : `${-d} days ago`;
}

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-border px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.14em] text-muted-foreground"><h4>{title}</h4>{aside}</div>
      {children}
    </section>
  );
}

function Row({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right"><span className="font-medium" style={{ color: tone }}>{value}</span>{sub ? <span className="block truncate text-[11px] text-muted-foreground">{sub}</span> : null}</dd>
    </div>
  );
}

function RequestChip({ info }: { info: PychardDeptDetail }) {
  const r = info.request;
  if (!r) return null;
  const [label, color] = r.review === "REJECTED" ? ["Request rejected", "var(--py-late)"]
    : r.review === "PENDING" ? ["Awaiting PM review", "var(--py-blocked)"]
    : r.plan === "PENDING_PM_APPROVAL" ? ["Plan awaiting approval", "var(--py-blocked)"]
    : r.plan === "DRAFT" ? ["Plan in draft", "#94a3b8"]
    : r.assigned || r.plan === "APPROVED" ? ["Assigned", "var(--py-done)"]
    : ["Approved, not assigned", "var(--py-blocked)"];
  return <span className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[10px]"><span className="size-1.5 rounded-full" style={{ background: color }} />{label}</span>;
}

/** Everything about one department's part of the project: progress, hours, dates, what's waiting, and the team. Shown inside the 3D view. */
export function DepartmentCard({ dept, side, pinned, onClose, className, person, onPointerEnter, onPointerLeave }: {
  dept: PychardProjectDepartment; side: "left" | "right"; pinned: boolean; onClose: () => void; className?: string;
  /** A person picked in the 3D view: their row is highlighted and scrolled into view. */
  person?: string | null;
  onPointerEnter?: () => void; onPointerLeave?: () => void;
}) {
  const picked = useRef<HTMLLIElement>(null);
  useEffect(() => { if (person) picked.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [person]);
  // "Now" for relative dates; the card re-mounts when another department opens, and data refreshes re-render it.
  const [now] = useState(() => Date.now());
  const p = dept.progress;
  const info = dept.info;
  const t = info.time;
  const d = info.dates;
  const counted = p.total - p.cancelled;
  const statusTotal = STATUS_ORDER.reduce((n, s) => n + (info.byStatus[s] ?? 0), 0);
  const estimatePct = t.estimatedHours ? Math.min(100, Math.round((t.loggedSeconds / 3600 / t.estimatedHours) * 100)) : null;
  const overEstimate = t.estimatedHours ? t.loggedSeconds / 3600 > t.estimatedHours : false;
  const endLate = !d.completedOn && d.plannedEnd && new Date(d.plannedEnd).getTime() < now;
  const taskPending = info.pending.filter((x) => x.items.length || !x.hint);
  const hiddenHours = dept.workers.some((w) => w.loggedSeconds === null);

  return (
    <aside
      className={cn("py-glass py-rise absolute top-16 bottom-14 z-20 flex w-[min(23rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl", side === "left" ? "left-3" : "right-3", className)}
      style={{ borderColor: `color-mix(in oklch, ${dept.color} 55%, transparent)` }}
      aria-live="polite"
      aria-label={`${dept.name} department`}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <header className="flex items-start gap-3 p-4 pb-3">
        <Ring percent={p.percent} size={60} stroke={6} color={dept.color} label={<span className="text-sm">{p.percent}%</span>} />
        <div className="min-w-0 flex-1">
          <p className="py-eyebrow">Department</p>
          <h3 className="truncate text-base font-semibold leading-tight">{dept.name}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{p.completed} of {counted} tasks done{p.cancelled ? ` · ${p.cancelled} cancelled` : ""}</p>
          {info.head ? <p className="truncate text-[11px] text-muted-foreground">Head: <span className="text-foreground">{info.head.name}</span></p> : null}
          <RequestChip info={info} />
        </div>
        {pinned ? <button type="button" onClick={onClose} className="pointer-events-auto rounded-md p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground" aria-label="Unpin department"><X className="size-4" /></button> : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* Task counts */}
        <dl className="grid grid-cols-3 gap-x-1 gap-y-2 px-4 pb-3 text-center text-[11px]">
          <div><dd className="py-num text-sm font-semibold" style={{ color: "var(--py-done)" }}>{p.completed}</dd><dt className="text-muted-foreground">Completed</dt></div>
          <div><dd className="py-num text-sm font-semibold">{p.inProgress}</dd><dt className="text-muted-foreground">Active</dt></div>
          <div><dd className="py-num text-sm font-semibold">{p.pending}</dd><dt className="text-muted-foreground">Pending</dt></div>
          <div><dd className="py-num text-sm font-semibold" style={{ color: p.overdue ? "var(--py-late)" : undefined }}>{p.overdue}</dd><dt className="text-muted-foreground">Overdue</dt></div>
          <div><dd className="py-num text-sm font-semibold" style={{ color: p.blocked ? "var(--py-blocked)" : undefined }}>{p.blocked}</dd><dt className="text-muted-foreground">Blocked</dt></div>
          <div><dd className="py-num text-sm font-semibold">{info.completedLast7Days}</dd><dt className="text-muted-foreground">Done in 7 days</dt></div>
        </dl>

        {statusTotal ? (
          <div className="px-4 pb-3">
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-foreground/[0.07]" role="img" aria-label="Tasks by status">
              {STATUS_ORDER.map((s) => info.byStatus[s] ? <span key={s} title={`${STATUS_META[s].label}: ${info.byStatus[s]}`} style={{ width: `${(info.byStatus[s] / statusTotal) * 100}%`, background: STATUS_META[s].color }} /> : null)}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {STATUS_ORDER.filter((s) => info.byStatus[s]).map((s) => (
                <li key={s} className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full" style={{ background: STATUS_META[s].color }} />{STATUS_META[s].label} <span className="py-num text-foreground">{info.byStatus[s]}</span></li>
              ))}
            </ul>
          </div>
        ) : <p className="px-4 pb-3 text-xs text-muted-foreground">No tasks in this department yet.</p>}

        {/* Hours */}
        <Section title="Time worked" aside={t.runningNow ? <span className="inline-flex items-center gap-1 normal-case tracking-normal text-[11px]" style={{ color: "var(--py-done)" }}><span className="size-1.5 animate-pulse rounded-full bg-current" />{t.runningNow} timer{t.runningNow === 1 ? "" : "s"} running</span> : null}>
          <div className="flex items-baseline gap-2">
            <span className="py-num text-xl font-semibold">{hours(t.loggedSeconds)}</span>
            <span className="text-xs text-muted-foreground">{t.estimatedHours != null ? <>of {hrs(t.estimatedHours)} estimated</> : "logged"}</span>
          </div>
          {estimatePct != null ? (
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]" role="img" aria-label={`${estimatePct}% of the estimate used`}>
              <span className="block h-full rounded-full" style={{ width: `${estimatePct}%`, background: overEstimate ? "var(--py-late)" : dept.color }} />
            </div>
          ) : null}
          <dl className="mt-2">
            {t.estimatedHours != null ? <Row label="Estimate left on open tasks" value={hrs(t.remainingEstimateHours ?? 0)} /> : null}
            {t.estimatedHours != null && overEstimate ? <Row label="Over estimate by" value={hours(t.loggedSeconds - t.estimatedHours * 3600)} tone="var(--py-late)" /> : null}
            <Row label="Tasks with an estimate" value={`${t.tasksWithEstimate} of ${t.tasksCounted}`} />
            {counted ? <Row label="Average per completed task" value={p.completed ? hours(t.loggedSeconds / p.completed) : "—"} /> : null}
            {t.formerSeconds ? <Row label="From people no longer on these tasks" value={hours(t.formerSeconds)} /> : null}
          </dl>
          {!t.loggedSeconds ? <p className="mt-1 text-[11px] text-muted-foreground">No time logged yet. Hours come from the task timers and manual time entries.</p> : null}
        </Section>

        {/* Dates */}
        <Section title="Dates">
          <dl>
            <Row label="Start date" value={day(d.plannedStart)} sub={d.plannedFrom && d.plannedStart ? PLANNED_FROM[d.plannedFrom] : undefined} />
            <Row label="End date" value={day(d.plannedEnd)} sub={d.plannedEnd ? (d.completedOn ? PLANNED_FROM[d.plannedFrom!] : `${endLate ? "Overdue, " : ""}${rel(d.plannedEnd, now)}`) : undefined} tone={endLate ? "var(--py-late)" : undefined} />
            <Row label="Work started" value={day(d.firstWork)} sub={d.firstWork ? "first time logged" : "no time logged yet"} />
            <Row label="Last worked" value={day(d.lastWork)} sub={d.lastWork ? rel(d.lastWork, now) : undefined} />
            {d.completedOn ? (
              <Row label="Completed on" value={day(d.completedOn)} tone="var(--py-done)" sub={d.plannedEnd ? (new Date(d.completedOn) <= new Date(d.plannedEnd) ? "on time" : `${differenceInCalendarDays(new Date(d.completedOn), new Date(d.plannedEnd))} days after the end date`) : undefined} />
            ) : (
              <Row label="Expected finish" value={day(d.expectedEnd)} sub={d.expectedEnd ? "latest due date of open tasks" : "open tasks have no due date"} tone={d.expectedEnd && d.plannedEnd && d.expectedEnd > d.plannedEnd ? "var(--py-blocked)" : undefined} />
            )}
            {d.nextDue ? <Row label="Next due" value={`${day(d.nextDue.due)} (${rel(d.nextDue.due, now)})`} sub={d.nextDue.title ? `${d.nextDue.taskNumber} · ${d.nextDue.title}` : undefined} tone={new Date(d.nextDue.due).getTime() < now ? "var(--py-late)" : undefined} /> : null}
            <Row label="Last activity" value={d.lastActivity ? `${day(d.lastActivity)}` : "—"} sub={d.lastActivity ? rel(d.lastActivity, now) : undefined} />
          </dl>
        </Section>

        {/* Scope */}
        {info.checklist.total || info.deliverables || info.quotation ? (
          <Section title="Scope">
            <dl>
              {info.deliverables ? <Row label="Deliverables done" value={`${info.deliverables.done} of ${info.deliverables.total}`} sub={info.deliverables.withTask < info.deliverables.total ? `${info.deliverables.total - info.deliverables.withTask} without a task yet` : undefined} /> : null}
              {info.checklist.total ? <Row label="Checklist items" value={`${info.checklist.done} of ${info.checklist.total}`} /> : null}
              {info.quotation ? <Row label="Approved estimate" value={new Intl.NumberFormat(undefined, { style: "currency", currency: info.quotation.currency, maximumFractionDigits: 0 }).format(info.quotation.amount)} /> : null}
            </dl>
          </Section>
        ) : null}

        {/* Pending */}
        <Section title="Pending" aside={info.pending.length ? <span className="py-num normal-case tracking-normal">{p.total - p.cancelled - p.completed} open</span> : null}>
          {info.pending.length ? (
            <ul className="space-y-2.5">
              {info.pending.map((g) => (
                <li key={g.kind}>
                  <p className="flex items-center gap-2 text-xs font-medium">
                    <span className="size-1.5 shrink-0 rounded-full" style={{ background: PENDING_TONE[g.kind] ?? "#94a3b8" }} />
                    <span className="flex-1">{g.label}</span>
                    {g.items.length || !g.hint ? <span className="py-num rounded-full bg-foreground/[0.07] px-1.5 text-[11px]">{g.count}</span> : null}
                  </p>
                  {g.hint ? <p className="ml-3.5 text-[11px] text-muted-foreground">{g.hint}</p> : null}
                  {g.items.length ? (
                    <ul className="mt-1 ml-3.5 space-y-1">
                      {g.items.map((it) => (
                        <li key={it.id}>
                          <Link href={`/tasks/${it.id}`} className="group -mx-1.5 block rounded-md px-1.5 py-1 text-[11px] leading-snug hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06] focus-visible:outline-none" title="Open task">
                            <span className="text-muted-foreground">{it.taskNumber}</span> <span className="text-foreground group-hover:text-primary group-hover:underline">{it.title}</span>
                            <span className="block text-muted-foreground">{it.owner ?? "No owner"}{it.due ? ` · due ${day(it.due)}` : ""}</span>
                            {it.note ? <span className="block italic text-muted-foreground">“{it.note}”</span> : null}
                          </Link>
                        </li>
                      ))}
                      {g.count > g.items.length ? <li className="text-[11px] text-muted-foreground">+{g.count - g.items.length} more</li> : null}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-muted-foreground">{counted ? "Nothing is waiting. All tasks here are completed." : "Nothing is waiting."}</p>}
          {!info.detail && taskPending.length ? <p className="mt-2 text-[11px] text-muted-foreground">Task names are hidden: this isn&apos;t one of your departments.</p> : null}
        </Section>

        {/* Team */}
        <Section title={`Team (${dept.workers.length})`}>
          <ul className="-mx-1.5 space-y-1">
            {dept.workers.length ? dept.workers.map((w) => {
              const body = (
                <>
                  <CartoonFace id={w.user.id} shirt={dept.color} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                      <span className={cn("truncate", w.canOpen && "group-hover:text-primary group-hover:underline")}>{w.user.name}</span>
                      {w.timerRunning ? <span className="size-1.5 shrink-0 animate-pulse rounded-full" style={{ background: "var(--py-done)" }} title="Timer running" /> : null}
                    </p>
                    <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground"><span className="size-1.5 shrink-0 rounded-full" style={{ background: DOT[w.status] }} />{LABEL[w.status]}{w.current ? ` · ${w.current}` : ""}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {w.completed} done · {w.open} open
                      {w.overdue ? <span style={{ color: "var(--py-late)" }}> · {w.overdue} overdue</span> : null}
                      {w.nextDue ? ` · next due ${day(w.nextDue)}` : ""}
                    </p>
                  </div>
                  {w.loggedSeconds !== null ? <span className="py-num shrink-0 text-[11px] text-foreground" title="Time logged here">{hours(w.loggedSeconds)}</span> : null}
                  {w.canOpen ? <ChevronRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden /> : null}
                </>
              );
              const row = cn("group flex items-center gap-2.5 rounded-lg px-1.5 py-1.5", person === w.user.id && "bg-foreground/[0.08] ring-1 ring-[color:var(--ring-c)]");
              return (
                <li key={w.user.id} ref={person === w.user.id ? picked : undefined} style={{ "--ring-c": dept.color } as React.CSSProperties}>
                  {w.canOpen ? (
                    <Link href={`/pychard/people/${w.user.id}`} className={cn(row, "hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.06] focus-visible:outline-none")} title={`Open ${w.user.name}'s contribution`}>{body}</Link>
                  ) : (
                    <div className={row} title="You can open only your own page, or others with the Contributions permission">{body}</div>
                  )}
                </li>
              );
            }) : <li className="px-2 py-3 text-sm text-muted-foreground">Nobody has a task in this department yet.</li>}
          </ul>
          {hiddenHours ? <p className="mt-1 text-[11px] text-muted-foreground">Other people&apos;s hours are shown only with the Contributions permission.</p> : null}
        </Section>
      </div>
      {!pinned ? <p className="border-t border-border px-4 py-1.5 text-center text-[10px] text-muted-foreground">Move onto the card to use it · click the department to keep it open</p> : null}
    </aside>
  );
}
