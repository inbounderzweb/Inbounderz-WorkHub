"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { addDays, addMonths, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { toast } from "sonner";
import { AlertCircle, AlertTriangle, ChevronLeft, ChevronRight, ListTodo, Plus } from "lucide-react";
import { useCurrentUser } from "@/components/providers/user-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorState } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { OPEN_CONTENT_STATUSES, shiftDay } from "@/lib/content-calendar";
import { day, formatDay } from "@/lib/dates";
import { api, ApiClientError, fetcher, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ContentItemDTO, ProjectCalendarDTO } from "@/types/content-calendar";
import { CalendarDayPanel, tone } from "./calendar-day-panel";
import { ContentPostDialog } from "./content-post-dialog";
import { PostTicketDialog, type PostForTicket } from "./post-ticket-dialog";

const key = (d: Date) => format(d, "yyyy-MM-dd");
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A day cell lists this many posts; with more, it lists one fewer and says how many are hidden. */
const CELL_LIMIT = 3;

/** What is being dragged: one post, or everything on a day that can still move. */
type Drag = { posts: ContentItemDTO[]; from: string; wholeDay: boolean };
/** A drop waiting for the user to confirm it. */
type Move = Drag & { to: string; staying: number };

/** Moving a whole day leaves published and cancelled posts where they are. */
const movable = (list: ContentItemDTO[]) => list.filter((i) => i.can.edit && OPEN_CONTENT_STATUSES.includes(i.status));
const countOf = (posts: ContentItemDTO[]) => (posts.length === 1 ? `"${posts[0].title}"` : `${posts.length} posts`);

/**
 * Month view of a project's planned posts and task due dates. Click a day for the details. Drag a post, or a
 * whole day, onto another day; after one confirmation it moves, and its reminders move with it.
 */
export function ProjectCalendar({ projectId }: { projectId: string }) {
  const today = key(new Date());
  const me = useCurrentUser();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState(today);
  const [editing, setEditing] = useState<{ post: ContentItemDTO | null } | null>(null);
  const [deleting, setDeleting] = useState<ContentItemDTO | null>(null);
  const [ticketFor, setTicketFor] = useState<PostForTicket | null>(null);
  const { data, error, mutate } = useSWR<ProjectCalendarDTO>(`/api/projects/${projectId}/calendar${qs({ month: format(month, "yyyy-MM"), today })}`, fetcher, { keepPreviousData: true, revalidateOnFocus: true });

  const [dragging, setDragging] = useState<Drag | null>(null);
  const [pendingMove, setPendingMove] = useState<Move | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const { mutate: mutateAny } = useSWRConfig();

  if (error) return <ErrorState message={error.message} onRetry={() => mutate()} />;
  if (!data) return <Skeleton className="h-[32rem] rounded-xl" />;

  const days: Date[] = [];
  for (let d = startOfWeek(month, { weekStartsOn: 1 }), end = endOfWeek(endOfMonth(month), { weekStartsOn: 1 }); d <= end; d = addDays(d, 1)) days.push(d);
  const posts = data.items.filter((i) => i.date === selected);
  const myMissed = data.missed.filter((i) => i.people.some((p) => p.id === me.id));
  const tasks = data.tasks.filter((t) => t.date === selected);

  const goTo = (date: string) => { setSelected(date); setMonth(startOfMonth(day(date))); };
  const move = (by: number) => { const m = addMonths(month, by); setMonth(m); setSelected(key(m)); };

  const beginDrag = (e: React.DragEvent, drag: Drag) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = "move";
    // Firefox only starts a drag when some data is set.
    e.dataTransfer.setData("text/plain", countOf(drag.posts));
    setDragging(drag);
  };
  const startDrag = (e: React.DragEvent, post: ContentItemDTO) => beginDrag(e, { posts: [post], from: post.date, wholeDay: false });
  const endDrag = () => { setDragging(null); setOver(null); };

  /** Nothing is saved on drop: it only opens the confirmation. */
  const drop = (to: string) => {
    if (dragging && dragging.from !== to) {
      const onDay = data.items.filter((i) => i.date === dragging.from).length;
      setPendingMove({ ...dragging, to, staying: dragging.wholeDay ? onDay - dragging.posts.length : 0 });
    }
    endDrag();
  };

  /** Shows the posts on their new day at once. Any the server refuses go back when the calendar reloads. */
  async function reschedule(posts: ContentItemDTO[], from: string, to: string, undo = true) {
    const ids = new Set(posts.map((p) => p.id));
    let moved: ContentItemDTO[] = [];
    let failure: unknown;
    await mutate(
      async (current) => {
        const results = await Promise.allSettled(posts.map((p) => api(`/api/projects/${projectId}/calendar/${p.id}`, { method: "PATCH", body: { date: to } })));
        moved = posts.filter((_, n) => results[n].status === "fulfilled");
        failure = results.find((r) => r.status === "rejected")?.reason;
        return current;
      },
      { optimisticData: (current) => ({ ...current!, items: current!.items.map((i) => (ids.has(i.id) ? { ...i, date: to } : i)) }), revalidate: true }
    );
    if (failure) {
      const why = failure instanceof ApiClientError ? failure.message : "Please try again.";
      toast.error(`Couldn't move ${posts.length - moved.length} of ${posts.length} post${posts.length > 1 ? "s" : ""}. ${why}`);
    }
    if (!moved.length) return;
    setSelected(to);
    toast.success(`${countOf(moved)} moved to ${formatDay(to, "d MMM")}`, undo ? { action: { label: "Undo", onClick: () => void reschedule(moved, to, from, false) } } : undefined);
    void mutateAny((k) => typeof k === "string" && k.startsWith("/api/reminders"));
  }

  async function markPosted(i: ContentItemDTO) {
    try {
      await api(`/api/projects/${projectId}/calendar/${i.id}`, { method: "PATCH", body: { status: "POSTED" } });
      toast.success(`"${i.title}" marked as posted`);
      void mutate();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't update the post");
    }
  }

  return (
    <div className="space-y-4">
      {myMissed.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertTriangle className="size-4" />
          <span className="font-medium">You have {myMissed.length} missed post{myMissed.length > 1 ? "s" : ""}:</span>
          {myMissed.slice(0, 6).map((m) => <button key={m.id} type="button" onClick={() => goTo(m.date)} className="underline underline-offset-2">{m.title} ({formatDay(m.date, "d MMM")})</button>)}
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="overflow-hidden rounded-xl border bg-card">
          <header className="flex flex-wrap items-center gap-2 border-b p-3">
            <Button variant="outline" size="icon-sm" onClick={() => move(-1)} aria-label="Previous month"><ChevronLeft /></Button>
            <h3 className="min-w-36 text-center text-sm font-semibold">{format(month, "MMMM yyyy")}</h3>
            <Button variant="outline" size="icon-sm" onClick={() => move(1)} aria-label="Next month"><ChevronRight /></Button>
            <Button variant="ghost" size="sm" onClick={() => goTo(today)}>Today</Button>
            <span className="hidden text-xs text-muted-foreground md:inline">Drag a post, or a whole day, to another date</span>
            <span className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><span className="size-2.5 rounded-full bg-red-600" />Yours: due now or missed</span>
              <span className="flex items-center gap-1"><span className="size-2.5 rounded-full bg-amber-400" />Yours: coming up</span>
            </span>
            {data.can.create ? <Button size="sm" className="ml-auto" onClick={() => setEditing({ post: null })}><Plus /> Add post</Button> : null}
          </header>
          <div className="grid grid-cols-7 border-b bg-muted/40 text-center text-xs font-medium text-muted-foreground">
            {WEEKDAYS.map((w) => <div key={w} className="py-2">{w}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d) => {
              const k = key(d);
              const isMine = (i: ContentItemDTO) => i.people.some((p) => p.id === me.id);
              // Your own first, then important ones, so they aren't hidden behind "+N more".
              const dayPosts = data.items.filter((i) => i.date === k).sort((a, b) => Number(isMine(b)) - Number(isMine(a)) || Number(b.important) - Number(a.important));
              // Warnings count only what the viewer still has to post.
              const todo = dayPosts.filter((i) => isMine(i) && OPEN_CONTENT_STATUSES.includes(i.status));
              const urgent = todo.filter((i) => i.important).length;
              // Set when there's a day or less left.
              const warning = !todo.length ? null : k < today ? "Missed" : k === today ? "Today" : k === shiftDay(today, 1) ? "Tomorrow" : null;
              const dayTasks = data.tasks.filter((t) => t.date === k).length;
              const shown = dayPosts.length > CELL_LIMIT ? CELL_LIMIT - 1 : dayPosts.length;
              const wholeDay = movable(dayPosts);
              return (
                <div key={k} draggable={wholeDay.length > 0} onDragStart={(e) => beginDrag(e, { posts: wholeDay, from: k, wholeDay: true })} onDragEnd={endDrag} role="button" tabIndex={0} aria-pressed={selected === k}
                  aria-label={`${format(d, "d MMMM")}: ${dayPosts.length} posts, ${dayTasks} tasks due${todo.length ? `, ${todo.length} for you to post${warning ? ` (${warning.toLowerCase()})` : ""}` : ""}${urgent ? `, ${urgent} important` : ""}`}
                  onClick={() => setSelected(k)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(k); } }}
                  onDragOver={(e) => { if (!dragging) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== k) setOver(k); }}
                  onDrop={(e) => { e.preventDefault(); drop(k); }}
                  className={cn("flex min-h-16 min-w-0 cursor-pointer flex-col items-stretch gap-1 border-r border-b p-1 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:min-h-28 sm:p-1.5 [&:nth-child(7n)]:border-r-0", d.getMonth() !== month.getMonth() && "bg-muted/20 text-muted-foreground", todo.length && (warning ? "bg-red-50" : "bg-amber-50"), selected === k && "bg-primary/5 ring-2 ring-primary ring-inset", dragging && over === k && "bg-primary/15 ring-2 ring-primary ring-inset")}>
                  <span className="flex flex-wrap items-center justify-between gap-1">
                    <span className={cn("flex size-6 items-center justify-center rounded-full text-xs", k === today && "bg-primary font-semibold text-primary-foreground")}>{d.getDate()}</span>
                    <span className="flex flex-wrap items-center gap-1">
                      {todo.length ? (
                        <span title={`${todo.length} for you to post`} className={cn("flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", warning ? "bg-red-600 text-white" : "bg-amber-400 text-amber-950")}>
                          <AlertTriangle className="size-3" aria-hidden />
                          {todo.length}
                          {warning ? <span className="hidden lg:inline">{warning}</span> : null}
                        </span>
                      ) : null}
                      {urgent ? <span title={`${urgent} important`} className="flex items-center rounded-full bg-red-600 p-0.5 text-white"><AlertCircle className="size-3" /></span> : null}
                    </span>
                  </span>
                  {dayPosts.slice(0, shown).map((i) => {
                    const mine = isMine(i);
                    return (
                    <span key={i.id} title={i.title} draggable={i.can.edit} onDragStart={(e) => startDrag(e, i)} onDragEnd={(e) => { e.stopPropagation(); endDrag(); }}
                      className={cn("truncate rounded px-1 py-0.5 text-[10px] font-medium sm:text-[11px]", tone(i, today, me.id), i.can.edit && "cursor-grab active:cursor-grabbing", mine && "border-l-4 border-primary", mine && i.important && "ring-1 ring-red-600 ring-inset", dragging?.posts.some((p) => p.id === i.id) && "opacity-40")}>
                      {mine ? <strong className="mr-1">You ·</strong> : null}{i.title}
                    </span>
                    );
                  })}
                  {dayPosts.length > shown ? <span className="text-[10px] font-medium text-primary sm:text-[11px]">+{dayPosts.length - shown} more</span> : null}
                  {dayTasks ? <span className="mt-auto flex items-center gap-1 text-[10px] text-muted-foreground"><ListTodo className="size-3" />{dayTasks}<span className="hidden sm:inline">task{dayTasks > 1 ? "s" : ""}</span></span> : null}
                </div>
              );
            })}
          </div>
        </section>

        {/* Keyed by day, so the search and the opened row reset when another day is picked. */}
        <CalendarDayPanel key={selected} date={selected} today={today} posts={posts} tasks={tasks} canCreate={data.can.create}
          onAdd={() => setEditing({ post: null })} onEdit={(post) => setEditing({ post })} onDelete={setDeleting} onPosted={(post) => void markPosted(post)} onRaiseTicket={setTicketFor}
          onDragStart={startDrag} onDragEnd={endDrag} />
      </div>

      {editing ? <ContentPostDialog projectId={projectId} post={editing.post} date={selected} people={data.people} onClose={() => setEditing(null)} onSaved={(raise) => { void mutate(); if (raise) setTicketFor(raise); }} /> : null}
      {ticketFor ? <PostTicketDialog projectId={projectId} post={ticketFor} onClose={() => setTicketFor(null)} onLinked={() => void mutate()} /> : null}
      <ConfirmDialog
        open={!!pendingMove}
        onOpenChange={(o) => !o && setPendingMove(null)}
        title={pendingMove ? `Move ${countOf(pendingMove.posts)}?` : ""}
        description={pendingMove ? (
          <div className="space-y-2">
            <p>From <strong>{formatDay(pendingMove.from, "EEEE, d MMMM")}</strong> to <strong>{formatDay(pendingMove.to, "EEEE, d MMMM")}</strong>. Reminders move too.</p>
            {pendingMove.staying ? <p>{pendingMove.staying} other post{pendingMove.staying > 1 ? "s" : ""} on that day will stay (already posted, cancelled, or not yours to edit).</p> : null}
            {pendingMove.to < today ? <p className="text-destructive">That date has already passed, so unposted items will show as missed.</p> : null}
          </div>
        ) : null}
        confirmLabel="Move"
        onConfirm={async () => {
          if (pendingMove) await reschedule(pendingMove.posts, pendingMove.from, pendingMove.to);
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.title}"?`}
        description="It is removed from the calendar and no more reminders are sent."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await api(`/api/projects/${projectId}/calendar/${deleting.id}`, { method: "DELETE" });
            toast.success("Post deleted");
            void mutate();
          } catch (err) {
            toast.error(err instanceof ApiClientError ? err.message : "Couldn't delete the post");
            return false;
          }
        }}
      />
    </div>
  );
}
