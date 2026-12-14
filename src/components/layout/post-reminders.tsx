"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import useSWR, { useSWRConfig } from "swr";
import { format, formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { BellRing, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { UserAvatar } from "@/components/shared/user-avatar";
import { ImportantBadge } from "@/components/projects/important-badge";
import { PLATFORM_LABELS, type ReminderKind } from "@/lib/content-calendar";
import { formatDay } from "@/lib/dates";
import { api, ApiClientError, fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ReminderDTO } from "@/types/content-calendar";
import type { NotificationDTO } from "@/types/dto";

const STORE = "workhub.reminders.seen";
const LABEL: Record<ReminderKind, string> = { OVERDUE: "Missed", TODAY: "Today", UPCOMING: "Coming up" };
const STYLE: Record<ReminderKind, string> = { OVERDUE: "bg-red-100 text-red-800", TODAY: "bg-amber-100 text-amber-900", UPCOMING: "bg-sky-100 text-sky-800" };
const noop = () => () => {};
/** A group of alike messages (say 16 posts moved at once) lists this many and counts the rest. */
const PER_GROUP = 3;

/**
 * Pops up what the signed-in person needs to know when they open the app: messages (someone mentioned them, or
 * changed their post) and reminders (posts coming up, due or missed). "Got it" marks the messages as read and
 * silences the reminders for the rest of this browser session and day. Just closing the popup only hides it for
 * the session, so unread messages come back next time.
 */
export function PostReminders() {
  // The viewer's own date; empty during server rendering.
  const today = useSyncExternalStore(noop, () => format(new Date(), "yyyy-MM-dd"), () => "");
  const { data: reminders, mutate } = useSWR<ReminderDTO[]>(today ? `/api/reminders?today=${today}` : null, fetcher, { refreshInterval: 5 * 60_000, revalidateOnFocus: true });
  const { data: messages, mutate: reloadMessages } = useSWR<NotificationDTO[]>(today ? "/api/reminders/messages" : null, fetcher, { refreshInterval: 60_000, revalidateOnFocus: true });
  const { mutate: mutateAny } = useSWRConfig();
  const [seen, setSeen] = useState<string[] | null>(null);
  const stored = useSyncExternalStore(noop, () => sessionStorage.getItem(STORE) ?? "", () => "");
  const dismissed = seen ?? (stored ? stored.split(",") : []);
  const idOf = (r: ReminderDTO) => `${today}|${r.id}|${r.kind}`;
  const due = [...(reminders ?? [])].sort((a, b) => Number(b.important) - Number(a.important));
  const inbox = messages ?? [];
  const open = due.some((r) => !dismissed.includes(idOf(r))) || inbox.some((m) => !dismissed.includes(m.id));

  // Same sender doing the same thing in the same project reads as one entry.
  const groups = new Map<string, NotificationDTO[]>();
  for (const m of inbox) groups.set(`${m.title}|${m.link}`, [...(groups.get(`${m.title}|${m.link}`) ?? []), m]);

  function hide() {
    const next = [...new Set([...dismissed, ...due.map(idOf), ...inbox.map((m) => m.id)])];
    sessionStorage.setItem(STORE, next.join(","));
    setSeen(next);
  }

  async function markRead(list: NotificationDTO[]) {
    try {
      await Promise.all(list.map((m) => api(`/api/notifications/${m.id}`, { method: "PATCH", body: { isRead: true } })));
      void reloadMessages();
      void mutateAny((k) => typeof k === "string" && k.startsWith("/api/notifications"));
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't mark the messages as read");
    }
  }

  async function posted(r: ReminderDTO) {
    try {
      await api(`/api/projects/${r.project.id}/calendar/${r.id}`, { method: "PATCH", body: { status: "POSTED" } });
      toast.success(`"${r.title}" marked as posted`);
      void mutate();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't update the post");
    }
  }

  if (!open) return null;
  const summary = [inbox.length ? `${inbox.length} new message${inbox.length > 1 ? "s" : ""}` : "", due.length ? `${due.length} post${due.length > 1 ? "s" : ""} to take care of` : ""].filter(Boolean).join(" and ");
  return (
    <Dialog open onOpenChange={(o) => !o && hide()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><BellRing className="size-5 text-amber-500" /> From your content calendar</DialogTitle>
          <DialogDescription>You have {summary}.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60dvh] space-y-4 overflow-y-auto">
          {inbox.length ? (
            <section className="space-y-1.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase">Messages for you</h4>
              <ul className="divide-y rounded-lg border">
                {[...groups.values()].map((list) => (
                  <li key={list[0].id} className="flex items-start gap-3 p-3">
                    {list[0].actor ? <UserAvatar name={list[0].actor.name} src={list[0].actor.avatarUrl} size="sm" /> : null}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-sm font-semibold">{list[0].title}{list.length > 1 ? ` (${list.length} posts)` : ""}</p>
                      {list.slice(0, PER_GROUP).map((m) => <p key={m.id} className="text-sm break-words whitespace-pre-line text-muted-foreground">{m.message}</p>)}
                      {list.length > PER_GROUP ? <p className="text-xs text-muted-foreground">and {list.length - PER_GROUP} more</p> : null}
                      <p className="text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(list[0].createdAt), { addSuffix: true })} ·{" "}
                        <Link href={list[0].link} onClick={() => { hide(); void markRead(list); }} className="font-medium text-primary hover:underline">Open calendar</Link>
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {due.length ? (
            <section className="space-y-1.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase">Reminders</h4>
              <ul className="divide-y rounded-lg border">
                {due.map((r) => (
                  <li key={r.id} className="flex items-start gap-3 p-3">
                    <span className={cn("mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", STYLE[r.kind])}>{LABEL[r.kind]}</span>
                    <div className="min-w-0 flex-1">
                      <Link href={`/projects/${r.project.id}?tab=calendar`} onClick={hide} className="text-sm font-medium break-words hover:text-primary">{r.title}</Link>
                      {r.important ? <ImportantBadge className="ml-2 align-middle" /> : null}
                      <p className="text-xs text-muted-foreground">{r.project.name} · {formatDay(r.date, "EEE d MMM")}{r.time ? ` at ${r.time}` : ""}{r.platforms.length ? ` · ${r.platforms.map((p) => PLATFORM_LABELS[p]).join(", ")}` : ""}</p>
                      <p className="text-xs text-muted-foreground">{r.people.map((p) => `@${p.name}`).join(" ")}</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => void posted(r)}><Check /> Posted</Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <DialogFooter><Button onClick={() => { hide(); void markRead(inbox); }}>Got it</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
