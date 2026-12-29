"use client";

import { useOpenForm } from "@/components/shared/form-route";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { Briefcase, GitMerge, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { initials } from "@/components/shared/user-avatar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shared/page-header";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { TableSkeleton } from "@/components/shared/skeletons";
import { useCan, useCurrentUser } from "@/components/providers/user-provider";
import { useDebounce } from "@/hooks/use-debounce";
import { DEFAULT_PAGE_SIZE, humanize } from "@/lib/constants";
import { fetcher, qs } from "@/lib/http";
import type { ClientDTO, Paginated } from "@/types/dto";
import { ClientStageBadge } from "./client-badges";
import { ATTENTION_ROW, AttentionBadge } from "@/components/shared/attention-badge";
import { cn } from "@/lib/utils";

export function ClientsView() {
  const me = useCurrentUser();
  const router = useRouter();
  const canCreate = useCan("client:create");
  const canManage = useCan("client:manage");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const openForm = useOpenForm();
  const search = useDebounce(q, 300);

  const { data, error, isLoading, mutate } = useSWR<Paginated<ClientDTO>>(`/api/clients${qs({ q: search, status, page, pageSize })}`, fetcher, { keepPreviousData: true });
  const filtersActive = !!(q || status);
  const full = data?.items.some((c) => c.viewLevel === "FULL");
  const showContact = data?.items.some((c) => c.contactPerson !== undefined);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Clients"
        description={me.role === "SALES_EXECUTIVE" ? "Clients you own." : me.role === "SUPER_ADMIN" || me.role === "PROJECT_MANAGER" ? "Every client in the organisation." : canCreate ? "Clients you own and clients of the projects you are involved in." : "Clients of the projects you are involved in."}
        actions={
          <>
            {canManage ? (
              <Button variant="outline" asChild>
                <Link href="/clients/duplicate-reviews"><GitMerge /> Duplicate reviews</Link>
              </Button>
            ) : null}
            {canCreate ? (
              <Button onClick={() => openForm("/clients/new")}>
                <Plus /> New client
              </Button>
            ) : null}
          </>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search clients…" className="bg-card pl-8" aria-label="Search clients" />
        </div>
        <Select value={status || "__all"} onValueChange={(v) => { setStatus(v === "__all" ? "" : v); setPage(1); }}>
          <SelectTrigger className="w-full bg-card sm:w-40" aria-label="Filter by status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all">All status</SelectItem>
            {["DRAFT", "PROSPECT", "ACTIVE", "INACTIVE", ...(me.role === "SUPER_ADMIN" ? ["ARCHIVED"] : [])].map((s) => <SelectItem key={s} value={s}>{humanize(s)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <div className="rounded-lg bg-card shadow-card"><ErrorState message={error.message} onRetry={() => mutate()} /></div>
      ) : isLoading && !data ? (
        <TableSkeleton cols={6} />
      ) : !data?.items.length ? (
        <div className="rounded-xl border border-dashed bg-card">
          <EmptyState
            icon={Briefcase}
            title={filtersActive ? "No clients match your search" : "No clients yet"}
            description={!filtersActive && canCreate ? "Add a client to start a project proposal." : undefined}
            action={!filtersActive && canCreate ? <Button size="sm" onClick={() => openForm("/clients/new")}><Plus /> New client</Button> : null}
          />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg bg-card shadow-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  {showContact ? <TableHead>Contact</TableHead> : null}
                  {showContact ? <TableHead>Sales owner</TableHead> : null}
                  {full ? <TableHead className="text-right">Projects</TableHead> : null}
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((c) => (
                  <TableRow key={c.id} className={cn("cursor-pointer", c.attention && ATTENTION_ROW)} onClick={() => router.push(`/clients/${c.id}`)}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-sm font-semibold text-primary">{initials(c.name)}</span>
                        <div className="min-w-0">
                          <span className="flex items-center gap-2"><Link href={`/clients/${c.id}`} className="font-semibold hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link>{c.attention ? <AttentionBadge kind={c.attention} /> : null}</span>
                          <p className="font-mono text-xs text-muted-foreground">{c.clientCode}{c.businessCategory ? ` · ${c.businessCategory}` : ""}</p>
                        </div>
                      </div>
                    </TableCell>
                    {showContact ? <TableCell>{c.contactPerson || "—"}{c.email ? <p className="text-xs text-muted-foreground">{c.email}</p> : null}</TableCell> : null}
                    {showContact ? <TableCell>{c.salesOwner?.name ?? <span className="text-muted-foreground">Unassigned</span>}</TableCell> : null}
                    {full ? <TableCell className="tabular text-right">{c.projectCount ?? "—"}</TableCell> : null}
                    <TableCell><ClientStageBadge status={c.status} latestProjectStatus={c.latestProjectStatus} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DataPagination page={data.page} pageSize={data.pageSize} total={data.total} totalPages={data.totalPages} onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }} label="clients" />
        </>
      )}

    </div>
  );
}
