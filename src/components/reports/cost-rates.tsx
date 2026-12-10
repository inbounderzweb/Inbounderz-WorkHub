"use client";

import { useState } from "react";
import useSWR from "swr";
import { format } from "date-fns";
import { History, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Panel } from "@/components/dashboard/panel";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { TableSkeleton } from "@/components/shared/skeletons";
import { api, ApiClientError, fetcher } from "@/lib/http";
import type { CostRateRow, CostRatesDTO } from "@/types/report";
import { fmtDay, fmtMoney, num } from "./shared";

/** Hourly cost per person, with history. A change is a new rate from a date; past entries keep the old rate. */
export function CostRatesTab() {
  const { data, error, isLoading, mutate } = useSWR<CostRatesDTO>("/api/reports/rates", fetcher);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<CostRateRow | null>(null);
  const [history, setHistory] = useState<CostRateRow | null>(null);
  const rows = (data?.rows ?? []).filter((r) => !q || `${r.user.name} ${r.user.employeeId} ${r.department ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const missing = data?.rows.filter((r) => !r.current).length ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Cost rates</h2>
          <p className="text-xs text-muted-foreground">What one hour of each person costs the company ({data?.currency ?? "…"}), e.g. monthly cost ÷ working hours. Used for labour cost and margins. {data && !data.canEdit ? "Only a Super Admin can change them." : null}</p>
        </div>
        <div className="relative"><Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" /><Input className="h-9 w-56 pl-8" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {missing ? <p className="rounded-lg border border-amber-300/60 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">{missing} {missing === 1 ? "person has" : "people have"} no rate. Their hours are reported as unpriced, and project margins stay hidden until they have one.</p> : null}
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : null}
      <Panel title="People">
        {isLoading ? <TableSkeleton rows={8} cols={5} /> : !rows.length ? <EmptyState title="Nobody found" className="py-12" /> : (
          <Table>
            <TableHeader><TableRow><TableHead>Employee</TableHead><TableHead>Department</TableHead><TableHead className="text-right">Rate per hour</TableHead><TableHead>Since</TableHead><TableHead className="w-40" /></TableRow></TableHeader>
            <TableBody>{rows.map((r) => (
              <TableRow key={r.user.id}>
                <TableCell><span className="font-medium">{r.user.name}</span><span className="block text-xs text-muted-foreground">{r.user.employeeId}{r.user.designation ? ` · ${r.user.designation}` : ""}</span></TableCell>
                <TableCell className="text-sm">{r.department ?? "—"}</TableCell>
                <TableCell className={num}>{r.current ? fmtMoney(r.current.hourlyCost, r.current.currency) : <span className="text-xs text-amber-600">Not set</span>}</TableCell>
                <TableCell className="text-sm">{r.current ? fmtDay(r.current.effectiveFrom) : "—"}{r.history.length > (r.current ? 1 : 0) ? <span className="block text-xs text-muted-foreground">{r.history.length} rates in history</span> : null}</TableCell>
                <TableCell className="text-right">
                  {r.history.length ? <Button variant="ghost" size="sm" onClick={() => setHistory(r)}><History className="size-4" /> History</Button> : null}
                  {data?.canEdit ? <Button variant="outline" size="sm" onClick={() => setEditing(r)}><Plus className="size-4" /> {r.current ? "New rate" : "Set rate"}</Button> : null}
                </TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      </Panel>
      {editing ? <RateDialog row={editing} currency={data?.currency ?? "INR"} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void mutate(); }} /> : null}
      {history ? <HistoryDialog row={history} canEdit={!!data?.canEdit} onClose={() => setHistory(null)} onChanged={async () => { const fresh = await mutate(); setHistory(fresh?.rows.find((x) => x.user.id === history.user.id) ?? null); }} /> : null}
    </div>
  );
}

function RateDialog({ row, currency, onClose, onSaved }: { row: CostRateRow; currency: string; onClose: () => void; onSaved: () => void }) {
  const [rate, setRate] = useState(row.current ? String(row.current.hourlyCost) : "");
  const [from, setFrom] = useState(format(new Date(), "yyyy-MM-01"));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api("/api/reports/rates", { method: "POST", body: { user: row.user.id, hourlyCost: Number(rate), effectiveFrom: from, note } });
      toast.success(`Rate saved for ${row.user.name}`);
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiClientError ? e.message : "Couldn't save the rate");
    } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{row.current ? "New rate" : "Set rate"}: {row.user.name}</DialogTitle><DialogDescription>Applies to time logged from the chosen date. Earlier time keeps the earlier rate, so past reports don&apos;t change.</DialogDescription></DialogHeader>
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">Cost per hour ({currency})<Input type="number" min={0} step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} autoFocus /></label>
          <label className="grid gap-1 text-sm">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">Note (optional)<Input value={note} maxLength={300} placeholder="e.g. Annual revision 2026" onChange={(e) => setNote(e.target.value)} /></label>
          {err ? <p className="text-sm text-destructive">{err}</p> : null}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || rate === "" || Number(rate) < 0 || !from}>{busy ? "Saving…" : "Save rate"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ row, canEdit, onClose, onChanged }: { row: CostRateRow; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const remove = async (id: string) => {
    if (!window.confirm("Remove this rate? Time from its date will be costed at the previous rate (or not at all).")) return;
    try { await api(`/api/reports/rates/${id}`, { method: "DELETE" }); toast.success("Rate removed"); onChanged(); } catch (e) { toast.error(e instanceof ApiClientError ? e.message : "Couldn't remove the rate"); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Rate history: {row.user.name}</DialogTitle><DialogDescription>Each rate applies from its date until the next one.</DialogDescription></DialogHeader>
        <Table>
          <TableHeader><TableRow><TableHead>From</TableHead><TableHead className="text-right">Per hour</TableHead><TableHead>Note</TableHead>{canEdit ? <TableHead /> : null}</TableRow></TableHeader>
          <TableBody>{row.history.map((h) => (
            <TableRow key={h.id}>
              <TableCell className="text-sm">{fmtDay(h.effectiveFrom)}<span className="block text-xs text-muted-foreground">by {h.createdBy ?? "—"}</span></TableCell>
              <TableCell className={num}>{fmtMoney(h.hourlyCost, h.currency)}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{h.note || "—"}</TableCell>
              {canEdit ? <TableCell className="text-right"><Button variant="ghost" size="icon" aria-label="Remove rate" onClick={() => remove(h.id)}><Trash2 className="size-4" /></Button></TableCell> : null}
            </TableRow>
          ))}</TableBody>
        </Table>
      </DialogContent>
    </Dialog>
  );
}
