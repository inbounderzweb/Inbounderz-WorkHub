"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ChevronDown, Clock, GripVertical, ListTodo, Pencil, Plus, Search, Ticket, Trash2 } from "lucide-react";
import { useCan, useCurrentUser } from "@/components/providers/user-provider";
import { TicketStatusBadge } from "@/components/shared/badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CONTENT_STATUS_LABELS, OPEN_CONTENT_STATUSES, PLATFORM_LABELS, shiftDay } from "@/lib/content-calendar";
import { humanize, TICKET_OPEN_STATUSES } from "@/lib/constants";
import { formatDay } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { CalendarTaskDTO, ContentItemDTO } from "@/types/content-calendar";
import { ImportantBadge } from "./important-badge";

/** Up to this many posts are shown in full; a busier day collapses them to one line each. */
const SHOW_IN_FULL = 3;
/** From this many entries a search box appears. */
const SEARCH_FROM = 7;

/**
 * Colour says what needs the viewer's attention: red = missed or due by tomorrow, amber = planned, blue = ready,
 * green = posted. Posts the viewer isn't on stay grey until they're posted.
 */
/** Yours to deliver: you are tagged on the post, or you are working on its open ticket. */
export function isMyPost(i: ContentItemDTO, me: string): boolean {
  if (i.people.some((p) => p.id === me)) return true;
  return !!i.ticket && i.ticket.assignee?.id === me && TICKET_OPEN_STATUSES.includes(i.ticket.status);
}

export function tone(i: ContentItemDTO, today: string, me: string) {
  if (i.status === "POSTED") return "bg-emerald-100 text-emerald-800";
  if (i.status === "CANCELLED") return "bg-slate-100 text-slate-500 line-through";
  if (!isMyPost(i, me)) return "bg-slate-100 text-slate-700";
  if (i.date <= shiftDay(today, 1)) return "bg-red-100 text-red-800";
  return i.status === "READY" ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-900";
}

type Props = {
  date: string;
  today: string;
  posts: ContentItemDTO[];
  tasks: CalendarTaskDTO[];
  canCreate: boolean;
  onAdd: () => void;
  onEdit: (post: ContentItemDTO) => void;
  onDelete: (post: ContentItemDTO) => void;
  onPosted: (post: ContentItemDTO) => void;
  onRaiseTicket: (post: ContentItemDTO) => void;
  onDragStart: (e: React.DragEvent, post: ContentItemDTO) => void;
  onDragEnd: () => void;
};

/** Everything on one day. Stays the same height however much there is: the list scrolls. */
export function CalendarDayPanel({ date, today, posts, tasks, canCreate, onAdd, onEdit, onDelete, onPosted, onRaiseTicket, onDragStart, onDragEnd }: Props) {
  const canRaiseTicket = useCan("ticket:create");
  const me = useCurrentUser();
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const matching = q ? posts.filter((p) => `${p.title} ${p.people.map((x) => x.name).join(" ")} ${p.platforms.map((x) => PLATFORM_LABELS[x]).join(" ")}`.toLowerCase().includes(q)) : posts;
  // Important first; otherwise in time order.
  const shownPosts = [...matching].sort((a, b) => Number(b.important) - Number(a.important));
  const shownTasks = q ? tasks.filter((t) => `${t.title} ${t.taskNumber} ${t.owner?.name ?? ""}`.toLowerCase().includes(q)) : tasks;
  const compact = posts.length > SHOW_IN_FULL;
  const done = posts.filter((p) => p.status === "POSTED").length;

  return (
    <aside className="flex max-h-[42rem] flex-col self-start overflow-hidden rounded-lg bg-card shadow-card" aria-live="polite">
      <header className="flex items-center justify-between gap-2 border-b p-3">
        <div>
          <h3 className="text-sm font-semibold">{formatDay(date, "EEEE, d MMMM")}</h3>
          {posts.length || tasks.length ? (
            <p className="text-xs text-muted-foreground">
              {posts.length} post{posts.length === 1 ? "" : "s"}{posts.length ? ` (${done} posted)` : ""} · {tasks.length} task{tasks.length === 1 ? "" : "s"}
            </p>
          ) : null}
        </div>
        {canCreate ? <Button variant="outline" size="sm" onClick={onAdd}><Plus /> Add</Button> : null}
      </header>
      {posts.length + tasks.length >= SEARCH_FROM ? (
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this day: name, person, platform…" className="pl-8" aria-label="Search this day" />
        </div>
      ) : null}
      {!posts.length && !tasks.length ? <p className="p-6 text-center text-sm text-muted-foreground">Nothing planned for this day.</p> : null}
      {q && !shownPosts.length && !shownTasks.length ? <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches “{query}”.</p> : null}
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
        {shownPosts.map((i) => {
          const full = !compact || opened === i.id;
          const missed = OPEN_CONTENT_STATUSES.includes(i.status) && i.date < today;
          return (
            <li key={i.id} draggable={i.can.edit} onDragStart={(e) => onDragStart(e, i)} onDragEnd={onDragEnd} className={cn("space-y-2 p-3", i.can.edit && "cursor-grab active:cursor-grabbing")}>
              <div className="flex items-start gap-2">
                {i.can.edit ? <GripVertical className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden /> : null}
                {compact ? (
                  <button type="button" onClick={() => setOpened(full ? null : i.id)} aria-expanded={full} className="flex min-w-0 flex-1 items-start gap-1 text-left text-sm font-medium">
                    <ChevronDown className={cn("mt-0.5 size-4 shrink-0 transition-transform", !full && "-rotate-90")} />
                    <span className={cn("min-w-0", full ? "break-words" : "truncate")}>{i.time ? <span className="mr-1.5 text-xs text-muted-foreground">{i.time}</span> : null}{i.title}</span>
                  </button>
                ) : <p className="min-w-0 flex-1 text-sm font-medium break-words">{i.title}</p>}
                {i.important ? <ImportantBadge /> : null}
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", tone(i, today, me.id))}>{missed ? "Missed" : CONTENT_STATUS_LABELS[i.status]}</span>
              </div>
              {full ? (
                <>
                  <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    {i.time ? <span className="flex items-center gap-1"><Clock className="size-3" />{i.time}</span> : null}
                    <span>{i.platforms.map((p) => PLATFORM_LABELS[p]).join(", ") || "No platform"}</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-xs text-muted-foreground">Assigned to</span>
                    {i.people.map((p) => <span key={p.id} className={cn("rounded-full border px-2 py-0.5 text-[11px]", p.id === me.id ? "border-primary bg-primary font-semibold text-primary-foreground" : "bg-secondary")}>{p.id === me.id ? "You" : `@${p.name}`}</span>)}
                  </div>
                  {i.createdBy ? <p className="text-xs text-muted-foreground">Added by {i.createdBy.id === me.id ? "you" : i.createdBy.name}</p> : null}
                  {i.notes ? <p className="text-xs whitespace-pre-wrap text-muted-foreground">{i.notes}</p> : null}
                  {i.ticket ? (
                    <Link href={`/tickets/${i.ticket.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border p-2 text-xs hover:bg-muted/50">
                      <Ticket className="size-4 text-muted-foreground" />
                      <span className="font-mono font-medium">{i.ticket.ticketNumber}</span>
                      <TicketStatusBadge status={i.ticket.status} />
                      <span className="text-muted-foreground">{i.ticket.assignee ? `Assigned to ${i.ticket.assignee.name}` : "Not assigned yet"}</span>
                    </Link>
                  ) : null}
                  {i.can.edit ? (
                    <div className="flex flex-wrap gap-1.5">
                      {OPEN_CONTENT_STATUSES.includes(i.status) ? <Button size="sm" variant="outline" onClick={() => onPosted(i)}><Check /> Posted</Button> : null}
                      {canRaiseTicket && OPEN_CONTENT_STATUSES.includes(i.status) && (!i.ticket || i.ticket.status === "REJECTED" || i.ticket.status === "CANCELLED") ? <Button size="sm" variant="outline" onClick={() => onRaiseTicket(i)}><Ticket /> Raise ticket</Button> : null}
                      <Button size="sm" variant="ghost" onClick={() => onEdit(i)}><Pencil /> Edit</Button>
                      {i.can.delete ? <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onDelete(i)}><Trash2 /> Delete</Button> : null}
                    </div>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
        {shownTasks.map((t) => (
          <li key={t.id} className="p-3">
            <Link href={`/tasks/${t.id}`} className="flex items-start gap-2 text-sm hover:text-primary">
              <ListTodo className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                <span className="block font-medium break-words">{t.title}</span>
                <span className="block text-xs text-muted-foreground">{t.taskNumber} · Task due · {humanize(t.status)}{t.owner ? ` · ${t.owner.name}` : ""}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </aside>
  );
}
