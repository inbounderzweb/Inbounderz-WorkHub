"use client";

import Link from "next/link";
import useSWR from "swr";
import { formatDistanceToNow } from "date-fns";
import { EmptyState } from "@/components/shared/states";
import { fetcher } from "@/lib/http";
import type { PendingVerificationDTO } from "@/types/dto";
import { Panel } from "./panel";

/** Sales requests waiting for the signed-in Project Manager to verify. */
export function PendingVerificationPanel() {
  const { data, error, isLoading, mutate } = useSWR<PendingVerificationDTO[]>("/api/handover/pending", fetcher);
  return (
    <Panel title="Pending verification" description="Sales requests waiting for you to verify and assign departments">
      {error ? <p role="alert" className="p-4 text-sm text-destructive">Could not load requests. <button type="button" className="underline" onClick={() => mutate()}>Retry</button></p>
        : isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p>
        : !data?.length ? <EmptyState title="Nothing to verify" description="New Sales requests appear here." />
        : <ul className="divide-y">{data.map((r) => (
          <li key={r.projectId} className="px-4 py-3 text-sm">
            <Link href={`/projects/${r.projectId}`} className="font-medium hover:underline">{r.name}</Link>
            <p className="text-xs text-muted-foreground">{r.client} · {r.code}{r.submittedBy ? ` · by ${r.submittedBy.name}` : ""}{r.submittedAt ? ` · ${formatDistanceToNow(new Date(r.submittedAt), { addSuffix: true })}` : ""}</p>
            {r.departments.length ? <p className="mt-1 text-xs">Departments: {r.departments.join(", ")}</p> : null}
          </li>))}</ul>}
    </Panel>
  );
}
