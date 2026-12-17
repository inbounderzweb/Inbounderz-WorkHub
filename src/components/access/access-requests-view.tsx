"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { Check, RotateCcw, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { PageHeader } from "@/components/shared/page-header";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useDepartmentOptions } from "@/hooks/use-options";
import { api, fetcher } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import type { RoleKey } from "@/lib/constants";
import type { AccessRequestDTO, AccessRequestList } from "@/types/access-request";

type Tab = "PENDING" | "REJECTED" | "APPROVED";
const TABS: { key: Tab; label: string }[] = [
  { key: "PENDING", label: "Waiting" },
  { key: "REJECTED", label: "Rejected" },
  { key: "APPROVED", label: "Approved" },
];
const NONE = "none";

export function AccessRequestsView() {
  const [tab, setTab] = useState<Tab>("PENDING");
  const key = `/api/access-requests?status=${tab}`;
  const { data, error, isLoading, mutate } = useSWR<AccessRequestList>(key, fetcher);
  const { mutate: mutateAll } = useSWRConfig();
  const [approving, setApproving] = useState<AccessRequestDTO | null>(null);
  const [rejecting, setRejecting] = useState<AccessRequestDTO | null>(null);

  async function refresh() {
    // This list, the other tabs' counts and the sidebar badge.
    await mutateAll((k) => typeof k === "string" && (k.startsWith("/api/access-requests") || k === "/api/nav-counts"));
  }

  async function reopen(r: AccessRequestDTO) {
    try {
      await api(`/api/access-requests/${r.id}/reopen`, { method: "POST" });
      toast.success(`${r.name} is waiting for approval again`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reopen");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Access requests"
        description="People who signed in with Google but are not employees yet. They can't see anything, and they don't appear anywhere in the app, until you approve them."
      />
      <div className="flex gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t.label}
            {data ? <span className="ml-1.5 text-xs text-muted-foreground">{data.counts[t.key]}</span> : null}
          </button>
        ))}
      </div>

      {error ? (
        <ErrorState onRetry={() => mutate()} />
      ) : isLoading ? (
        <div className="flex justify-center py-12"><Spinner /></div>
      ) : !data?.items.length ? (
        <EmptyState icon={ShieldCheck} title={tab === "PENDING" ? "Nobody is waiting" : "Nothing here"} description={tab === "PENDING" ? "When someone new signs in with Google, they show up here." : undefined} />
      ) : (
        <ul className="divide-y rounded-lg bg-card shadow-card">
          {data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <UserAvatar name={r.name} src={r.picture} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{r.name}</p>
                <p className="truncate text-sm text-muted-foreground">{r.email}</p>
                <p className="text-xs text-muted-foreground">
                  {r.status === "PENDING" ? `Asked ${new Date(r.requestedAt).toLocaleString()}${r.attempts > 1 ? ` · tried ${r.attempts} times` : ""}` : `${r.status === "APPROVED" ? "Approved" : "Rejected"} by ${r.decidedBy ?? "someone"}${r.decidedAt ? ` · ${new Date(r.decidedAt).toLocaleDateString()}` : ""}${r.reason ? ` · ${r.reason}` : ""}`}
                </p>
              </div>
              {r.status === "PENDING" ? (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setApproving(r)}><Check /> Approve</Button>
                  <Button size="sm" variant="outline" onClick={() => setRejecting(r)}><X /> Reject</Button>
                </div>
              ) : r.status === "REJECTED" ? (
                <Button size="sm" variant="outline" onClick={() => reopen(r)}><RotateCcw /> Reopen</Button>
              ) : (
                <Badge variant="secondary">Employee</Badge>
              )}
            </li>
          ))}
        </ul>
      )}

      <ApproveDialog request={approving} roles={data?.roles ?? []} onClose={() => setApproving(null)} onDone={refresh} />
      <RejectDialog request={rejecting} onClose={() => setRejecting(null)} onDone={refresh} />
    </div>
  );
}

function ApproveDialog({ request, roles, onClose, onDone }: { request: AccessRequestDTO | null; roles: { key: RoleKey; name: string }[]; onClose: () => void; onDone: () => Promise<void> }) {
  const [role, setRole] = useState<RoleKey | "">("");
  const [department, setDepartment] = useState(NONE);
  const [busy, setBusy] = useState(false);
  const { data: departments } = useDepartmentOptions(!!request);

  async function submit() {
    if (!request || !role) return;
    setBusy(true);
    try {
      await api(`/api/access-requests/${request.id}/approve`, { method: "POST", body: { role, department: department === NONE ? "" : department } });
      toast.success(`${request.name} can now sign in`);
      onClose();
      await onDone();
    } catch (e) {
      handleFormError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!request} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Approve {request?.name}</DialogTitle>
          <DialogDescription>{request?.email} becomes an employee and can sign in with Google straight away. Pick what they are allowed to do.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Role</label>
            <Select value={role} onValueChange={(v) => setRole(v as RoleKey)}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select role" /></SelectTrigger>
              <SelectContent>{roles.map((r) => <SelectItem key={r.key} value={r.key}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Department (optional)</label>
            <Select value={department} onValueChange={setDepartment}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No department yet</SelectItem>
                {departments?.filter((d) => d.status === "ACTIVE").map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={!role || busy}>{busy ? <Spinner /> : null} Approve</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({ request, onClose, onDone }: { request: AccessRequestDTO | null; onClose: () => void; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!request) return;
    setBusy(true);
    try {
      await api(`/api/access-requests/${request.id}/reject`, { method: "POST", body: { reason } });
      toast.success(`${request.name} was rejected`);
      setReason("");
      onClose();
      await onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reject");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={!!request} onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reject {request?.name}?</DialogTitle>
          <DialogDescription>They stay blocked and see &ldquo;access was declined&rdquo; when they sign in. You can reopen the request later.</DialogDescription>
        </DialogHeader>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional, only your team sees it)" maxLength={300} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={submit} disabled={busy}>{busy ? <Spinner /> : null} Reject</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
