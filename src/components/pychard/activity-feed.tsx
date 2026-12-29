"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, CheckCircle2, CircleDot, FolderKanban, MessageSquare, RotateCcw, Sparkles, UserPlus } from "lucide-react";
import { fetcher, qs } from "@/lib/http";
import type { Paginated } from "@/types/dto";
import type { PychardActivityItem } from "@/types/pychard";
import { Empty, Glass, PanelHead } from "./ui";

const KINDS = [
  ["all", "Everything"],
  ["created", "Created"],
  ["assigned", "Assigned"],
  ["status", "Status changes"],
  ["completed", "Completed"],
  ["reopened", "Reopened"],
  ["review", "Reviews"],
  ["blocker", "Blockers"],
  ["comment", "Comments"],
  ["project", "Project events"],
] as const;

const ICON: Record<string, typeof CircleDot> = {
  CREATED: Sparkles, SUBTASK_ADDED: Sparkles, ASSIGNED: UserPlus, COLLABORATOR_ADDED: UserPlus, APPROVED: CheckCircle2,
  REOPENED: RotateCcw, BLOCKER_REPORTED: AlertTriangle, BLOCKER_CLEARED: CheckCircle2, COMMENTED: MessageSquare,
};

/** Activity, newest first, with a type filter and "Show more". Refreshes live with the rest of the page. */
export function ActivityFeed({ project, from, to, className, title = "Recent activity" }: { project?: string; from?: string; to?: string; className?: string; title?: string }) {
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>("all");
  const [pageSize, setPageSize] = useState(15);
  const { data, isLoading } = useSWR<Paginated<PychardActivityItem>>(`/api/pychard/activity${qs({ project, from, to, kind, pageSize })}`, fetcher, { keepPreviousData: true });

  return (
    <Glass className={className}>
      <PanelHead
        eyebrow="Live feed"
        title={title}
        action={
          <select aria-label="Show" className="py-field h-8 text-xs" value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setPageSize(15); }}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        }
      />
      {!data && isLoading ? (
        <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-foreground/5 motion-reduce:animate-none" />)}</div>
      ) : !data?.items.length ? (
        <Empty title="Nothing here yet">Activity on the projects you can see shows up here as it happens.</Empty>
      ) : (
        <>
          <ol className="max-h-[520px] divide-y divide-border overflow-y-auto">
            {data.items.map((a) => {
              const Icon = a.source === "PROJECT" ? FolderKanban : ICON[a.action] ?? CircleDot;
              const href = a.entity.type === "Task" ? `/tasks/${a.entity.id}` : `/pychard/projects/${a.entity.id}`;
              return (
                <li key={`${a.source}-${a.id}`} className="flex gap-3 px-5 py-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground"><Icon className="size-3.5" /></span>
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="leading-snug"><span className="font-medium">{a.actor?.name ?? "System"}</span> <span className="text-muted-foreground">{a.description}</span></p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <Link href={href} className="max-w-64 truncate hover:text-foreground">{a.entity.label}</Link>
                      {a.project && a.entity.type === "Task" ? <span>· {a.project.code}</span> : null}
                      {a.department ? <span>· {a.department.name}</span> : null}
                      <time dateTime={a.createdAt} title={new Date(a.createdAt).toLocaleString()}>· {formatDistanceToNow(new Date(a.createdAt), { addSuffix: true })}</time>
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
          {data.total > data.items.length && pageSize < 50 ? (
            <div className="border-t border-border px-5 py-3 text-center">
              <button type="button" className="text-sm text-primary hover:underline" onClick={() => setPageSize((n) => Math.min(50, n + 15))}>Show more</button>
            </div>
          ) : null}
        </>
      )}
    </Glass>
  );
}
