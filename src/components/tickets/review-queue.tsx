"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { format } from "date-fns";
import { AlarmClock, ClipboardCheck, ListChecks, Search, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataPagination } from "@/components/shared/data-pagination";
import { PageHeader } from "@/components/shared/page-header";
import { DepartmentChip } from "@/components/shared/badges";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { TableSkeleton } from "@/components/shared/skeletons";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useDebounce } from "@/hooks/use-debounce";
import { fetcher, qs } from "@/lib/http";
import { REVIEW_OVERDUE_HOURS } from "@/lib/constants";
import type { Paginated, ReviewQueueRowDTO, TaskReviewRowDTO } from "@/types/dto";
import { ReviewStatusBadge } from "./review-status-badge";
import { ATTENTION_ROW, AttentionBadge } from "@/components/shared/attention-badge";
import { cn } from "@/lib/utils";

const FILTERS = [
  { value: "all", label: "All reviews" },
  { value: "pending", label: "Pending review" },
  { value: "changes", label: "Changes requested" },
  { value: "approved", label: "Approved" },
  { value: "overdue", label: "Overdue reviews" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

function Person({ name }: { name: string | null }) {
  if (!name) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex items-center gap-2">
      <UserAvatar name={name} size="sm" />
      <span className="max-w-32 truncate text-sm">{name}</span>
    </span>
  );
}

type Kind = "tasks" | "tickets";

function useReviews<T>(kind: Kind, active: boolean, params: { filter: Filter; q: string; page: number; pageSize: number }) {
  // The other tab only needs its total for the count, so it asks for a single row.
  const query = active ? params : { filter: params.filter, q: params.q, page: 1, pageSize: 1 };
  return useSWR<Paginated<T>>(`/api/${kind}/reviews${qs(query)}`, fetcher, { keepPreviousData: true, refreshInterval: 30_000 });
}

/**
 * Work waiting for a review decision. Tasks: the ones you may approve (Project Managers see every task of
 * their projects, department heads and team leaders their departments' tasks). Tickets: reviews routed to
 * you, plus (for Project Managers) the reviews of tickets you triage. The Review button only appears for
 * people who can decide; the server enforces this independently.
 */
export function ReviewQueue() {
  const [kind, setKind] = useState<Kind>("tasks");
  const [filter, setFilter] = useState<Filter>("pending");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const search = useDebounce(q, 300);
  const params = { filter, q: search, page, pageSize };
  const tasks = useReviews<TaskReviewRowDTO>("tasks", kind === "tasks", params);
  const tickets = useReviews<ReviewQueueRowDTO>("tickets", kind === "tickets", params);
  const { data, error, isLoading, mutate } = kind === "tasks" ? tasks : tickets;
  const empty = !data?.items.length;

  return (
    <div className="space-y-5">
      <PageHeader title="Review queue" description="Finished work waiting for a reviewer's decision. Rejected work returns to the assignee and comes back here to the same reviewer." />

      <div className="rounded-lg bg-card shadow-card">
        <div className="flex flex-col gap-3 border-b p-3">
          <Tabs value={kind} onValueChange={(v) => { setKind(v as Kind); setPage(1); }}>
            <TabsList>
              <TabsTrigger value="tasks" className="gap-1.5"><ListChecks className="size-4" /> Tasks <Count n={tasks.data?.total} /></TabsTrigger>
              <TabsTrigger value="tickets" className="gap-1.5"><Ticket className="size-4" /> Tickets <Count n={tickets.data?.total} /></TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Tabs value={filter} onValueChange={(v) => { setFilter(v as Filter); setPage(1); }}>
              <TabsList className="h-auto flex-wrap">
                {FILTERS.map((f) => <TabsTrigger key={f.value} value={f.value}>{f.label}</TabsTrigger>)}
              </TabsList>
            </Tabs>
            <div className="relative w-full lg:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={kind === "tasks" ? "Search task or title…" : "Search ticket or title…"} className="pl-8" aria-label="Search reviews" />
            </div>
          </div>
        </div>

        {error ? (
          <ErrorState message={error.message} onRetry={() => mutate()} />
        ) : isLoading && !data ? (
          <TableSkeleton rows={6} cols={7} />
        ) : empty ? (
          <EmptyState
            icon={ClipboardCheck}
            title={search || filter !== "all" ? "No reviews match" : "Nothing to review"}
            description={
              filter === "overdue"
                ? `Reviews waiting longer than ${REVIEW_OVERDUE_HOURS} hours appear here.`
                : kind === "tasks"
                  ? "When someone submits a task you can approve, it appears here."
                  : "When an assignee submits work and you are its reviewer, it appears here."
            }
          />
        ) : (
          <>
            {kind === "tasks" ? <TaskRows items={tasks.data!.items} /> : <TicketRows items={tickets.data!.items} />}
            <DataPagination page={data!.page} pageSize={data!.pageSize} total={data!.total} totalPages={data!.totalPages} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} label="reviews" />
          </>
        )}
      </div>
    </div>
  );
}

function Count({ n }: { n: number | undefined }) {
  if (n === undefined) return null;
  return <span className="tabular rounded-full bg-muted px-1.5 text-[11px] font-semibold text-muted-foreground">{n}</span>;
}

function Submitted({ at }: { at: string | null }) {
  return <>{at ? format(new Date(at), "d MMM yyyy, HH:mm") : "—"}</>;
}

function StatusCell({ status, overdue }: { status: ReviewQueueRowDTO["reviewStatus"]; overdue: boolean }) {
  return (
    <span className="flex flex-col items-start gap-1">
      <ReviewStatusBadge status={status} />
      {overdue ? <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600"><AlarmClock className="size-3" /> Overdue</span> : null}
    </span>
  );
}

function ActionCell({ href, canReview }: { href: string; canReview: boolean }) {
  return canReview ? (
    <Button size="sm" asChild><Link href={href}>Review</Link></Button>
  ) : (
    <Button size="sm" variant="ghost" asChild><Link href={href}>View</Link></Button>
  );
}

function TaskRows({ items }: { items: TaskReviewRowDTO[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-4">Task</TableHead>
          <TableHead className="hidden lg:table-cell">Project · Department</TableHead>
          <TableHead className="hidden md:table-cell">Submitted by</TableHead>
          <TableHead className="hidden 2xl:table-cell">Reviewer</TableHead>
          <TableHead className="hidden lg:table-cell">Submitted</TableHead>
          <TableHead className="hidden sm:table-cell">Review status</TableHead>
          <TableHead className="pr-4 text-right">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((r) => (
          <TableRow key={r.id} className={cn(r.attention && ATTENTION_ROW)}>
            <TableCell className="max-w-[320px] pl-4">
              <span className="flex min-w-0 items-center gap-2"><Link href={`/tasks/${r.id}`} className="truncate font-medium hover:text-primary">{r.title}</Link>{r.attention ? <AttentionBadge kind={r.attention} /> : null}</span>
              <span className="font-mono text-xs text-muted-foreground">{r.taskNumber}</span>
            </TableCell>
            <TableCell className="hidden max-w-[240px] lg:table-cell">
              <span className="block truncate text-sm">{r.project?.name ?? "—"}</span>
              {r.department ? <DepartmentChip name={r.department.name} color={r.department.color} /> : null}
            </TableCell>
            <TableCell className="hidden md:table-cell"><Person name={r.owner?.name ?? null} /></TableCell>
            <TableCell className="hidden 2xl:table-cell">
              {r.approvedBy ? <Person name={r.approvedBy.name} /> : <span className="text-sm text-muted-foreground">{r.reviewerLabel}</span>}
            </TableCell>
            <TableCell className="tabular hidden whitespace-nowrap text-sm text-muted-foreground lg:table-cell"><Submitted at={r.submittedAt} /></TableCell>
            <TableCell className="hidden sm:table-cell"><StatusCell status={r.reviewStatus} overdue={r.isOverdue} /></TableCell>
            <TableCell className="pr-4 text-right"><ActionCell href={`/tasks/${r.id}`} canReview={r.canReview} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function TicketRows({ items }: { items: ReviewQueueRowDTO[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-4">Ticket</TableHead>
          <TableHead className="hidden lg:table-cell">Department</TableHead>
          <TableHead className="hidden md:table-cell">Assigned to</TableHead>
          <TableHead className="hidden md:table-cell">Reviewer</TableHead>
          <TableHead className="hidden sm:table-cell">Submitted</TableHead>
          <TableHead>Review status</TableHead>
          <TableHead className="pr-4 text-right">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((r) => (
          <TableRow key={r.id} className={cn(r.attention && ATTENTION_ROW)}>
            <TableCell className="max-w-[320px] pl-4">
              <span className="flex min-w-0 items-center gap-2"><Link href={`/tickets/${r.id}`} className="truncate font-medium hover:text-primary">{r.title}</Link>{r.attention ? <AttentionBadge kind={r.attention} /> : null}</span>
              <span className="font-mono text-xs text-muted-foreground">{r.ticketNumber}</span>
            </TableCell>
            <TableCell className="hidden lg:table-cell">{r.targetDepartment ? <DepartmentChip name={r.targetDepartment.name} color={r.targetDepartment.color} /> : "—"}</TableCell>
            <TableCell className="hidden md:table-cell"><Person name={r.assignee?.name ?? null} /></TableCell>
            <TableCell className="hidden md:table-cell">
              <Person name={r.reviewerName} />
              {r.legacyReviewer ? <span className="text-[11px] text-muted-foreground">requester (no reviewer assigned)</span> : null}
            </TableCell>
            <TableCell className="tabular hidden whitespace-nowrap text-sm text-muted-foreground sm:table-cell"><Submitted at={r.submittedAt} /></TableCell>
            <TableCell><StatusCell status={r.reviewStatus} overdue={r.isOverdue} /></TableCell>
            <TableCell className="pr-4 text-right"><ActionCell href={`/tickets/${r.id}`} canReview={r.canReview} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
