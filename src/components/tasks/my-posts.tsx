"use client";

import Link from "next/link";
import { toast } from "sonner";
import { format } from "date-fns";
import { CalendarDays, Check } from "lucide-react";
import type { KeyedMutator } from "swr";
import { ImportantBadge } from "@/components/projects/important-badge";
import { Button } from "@/components/ui/button";
import { PLATFORM_LABELS, shiftDay, type ReminderKind } from "@/lib/content-calendar";
import { formatDay } from "@/lib/dates";
import { api, ApiClientError } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { MyPostDTO } from "@/types/content-calendar";

const LABEL: Record<ReminderKind, string> = { OVERDUE: "Missed", TODAY: "Post today", UPCOMING: "Upcoming" };
const STYLE: Record<ReminderKind, string> = { OVERDUE: "bg-red-100 text-red-800", TODAY: "bg-amber-100 text-amber-900", UPCOMING: "bg-sky-100 text-sky-800" };

/** "Today · Friday, 11 December" */
function heading(date: string) {
  const today = format(new Date(), "yyyy-MM-dd");
  const near = date === today ? "Today · " : date === shiftDay(today, 1) ? "Tomorrow · " : date < today ? "Missed · " : "";
  return near + formatDay(date, "EEEE, d MMMM");
}

/** Calendar posts with your name on them, date by date, important ones first within a day. */
export function MyPosts({ posts, reload }: { posts: MyPostDTO[] | undefined; reload: KeyedMutator<MyPostDTO[]> }) {
  async function posted(p: MyPostDTO) {
    try {
      await api(`/api/projects/${p.project.id}/calendar/${p.id}`, { method: "PATCH", body: { status: "POSTED" } });
      toast.success(`"${p.title}" marked as posted`);
      void reload();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't update the post");
    }
  }

  if (!posts) return <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>;
  if (!posts.length) return <p className="rounded-lg bg-card shadow-card p-8 text-center text-sm text-muted-foreground">No posts are waiting for you. When someone mentions you on a project calendar, it appears here.</p>;
  const days = [...new Set(posts.map((p) => p.date))];
  return (
    <div className="space-y-5">
      {days.map((date) => {
        const list = posts.filter((p) => p.date === date).sort((a, b) => Number(b.important) - Number(a.important));
        const urgent = list.filter((p) => p.important).length;
        return (
          <section key={date} className="space-y-2">
            <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {heading(date)}
              <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] text-primary-foreground">{list.length} for you</span>
              {urgent ? <span className="rounded-full bg-red-600 px-2 py-0.5 text-[10px] text-white">{urgent} important</span> : null}
            </h3>
            <ul className="divide-y overflow-hidden rounded-lg bg-card shadow-card">
              {list.map((p) => (
                <li key={p.id} className={cn("flex flex-wrap items-start gap-3 p-4", p.important && "border-l-4 border-l-red-600")}>
                  <span className={cn("mt-0.5 w-20 shrink-0 rounded-full py-0.5 text-center text-[11px] font-semibold", STYLE[p.kind])}>{LABEL[p.kind]}</span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold break-words">{p.title}{p.important ? <ImportantBadge /> : null}</p>
                    {p.time ? <p className="text-sm">Post at {p.time}</p> : null}
                    <p className="text-xs text-muted-foreground">
                      {p.project.name}{p.platforms.length ? ` · ${p.platforms.map((x) => PLATFORM_LABELS[x]).join(", ")}` : ""}{p.createdBy ? ` · Added by ${p.createdBy.name}` : ""}
                    </p>
                    {p.notes ? <p className="text-xs whitespace-pre-wrap text-muted-foreground">Note: {p.notes}</p> : null}
                  </div>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => void posted(p)}><Check /> Posted</Button>
                    <Button size="sm" variant="ghost" asChild><Link href={`/projects/${p.project.id}?tab=calendar`}><CalendarDays /> Open calendar</Link></Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
