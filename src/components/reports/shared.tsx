"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { endOfMonth, endOfQuarter, endOfYear, format, startOfMonth, startOfQuarter, startOfYear, subMonths, subQuarters } from "date-fns";
import { ChevronDown, Download, FileSpreadsheet, FileText, FilterX, Info, Sheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ReportOptionsDTO } from "@/types/report";

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/** Decimal hours, as timesheets and invoices use them: "12.5 h". */
export function hrs(seconds: number | null | undefined, digits = 1): string {
  if (seconds == null) return "—";
  const h = seconds / 3600;
  return `${h.toLocaleString(undefined, { minimumFractionDigits: h && Math.abs(h) < 10 ? digits : 0, maximumFractionDigits: digits })} h`;
}
export const fmtHours = (h: number | null | undefined) => (h == null ? "—" : `${h.toLocaleString(undefined, { maximumFractionDigits: 1 })} h`);
export function fmtMoney(n: number | null | undefined, currency: string): string {
  if (n == null) return "—";
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
}
export const fmtPct = (n: number | null | undefined, signed = false) => (n == null ? "—" : `${signed && n > 0 ? "+" : ""}${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`);
export const fmtDay = (iso: string | null | undefined) => (iso ? format(new Date(iso), "d MMM yyyy") : "—");
export const fmtDateTime = (iso: string | null | undefined) => (iso ? format(new Date(iso), "d MMM, HH:mm") : "—");
export const onTimeText = (onTime: number, withDue: number) => (withDue ? `${Math.round((onTime / withDue) * 100)}% (${onTime}/${withDue})` : "—");

/** Over the estimate / budget is red, under is green, within ±tolerance is plain. */
export function varianceTone(v: number | null | undefined, tolerance = 20) {
  if (v == null || Math.abs(v) <= tolerance) return "";
  return v > 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400";
}

/* ------------------------------------------------------------------ */
/* Filters in the URL (so a report can be bookmarked or shared)        */
/* ------------------------------------------------------------------ */

export const FILTER_KEYS = ["from", "to", "project", "department", "employee", "client", "status", "kind"] as const;
export type Filters = Record<(typeof FILTER_KEYS)[number], string> & { page: number; pageSize: number; tab: string };

export function useReportFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo<Filters>(() => {
    const now = new Date();
    const f = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ""])) as unknown as Filters;
    f.from ||= format(startOfMonth(now), "yyyy-MM-dd");
    f.to ||= format(now, "yyyy-MM-dd");
    f.page = Number(params.get("page")) || 1;
    f.pageSize = Number(params.get("pageSize")) || 50;
    f.tab = params.get("tab") || "summary";
    return f;
  }, [params]);
  const set = useCallback((patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    // Any filter change goes back to page 1.
    if (!("page" in patch)) next.page = 1;
    router.replace(`${pathname}${qs({ ...next, page: next.page === 1 ? "" : next.page, pageSize: next.pageSize === 50 ? "" : next.pageSize, tab: next.tab === "summary" ? "" : next.tab })}`, { scroll: false });
  }, [filters, pathname, router]);
  /** The query string for an API call (without the tab). */
  const query = (extra: Record<string, string | number> = {}) => qs({ from: filters.from, to: filters.to, project: filters.project, department: filters.department, employee: filters.employee, client: filters.client, status: filters.status, kind: filters.kind, ...extra });
  return { filters, set, query };
}

const PRESETS: { label: string; range: () => [Date, Date] }[] = [
  { label: "This month", range: () => [startOfMonth(new Date()), new Date()] },
  { label: "Last month", range: () => { const d = subMonths(new Date(), 1); return [startOfMonth(d), endOfMonth(d)]; } },
  { label: "This quarter", range: () => [startOfQuarter(new Date()), new Date()] },
  { label: "Last quarter", range: () => { const d = subQuarters(new Date(), 1); return [startOfQuarter(d), endOfQuarter(d)]; } },
  { label: "This year", range: () => [startOfYear(new Date()), new Date()] },
  { label: "Last year", range: () => { const d = new Date(new Date().getFullYear() - 1, 5, 1); return [startOfYear(d), endOfYear(d)]; } },
];

const ALL = "__all";

export function FilterBar({ options, filters, set, show = ["project", "department", "employee", "client"] }: {
  options: ReportOptionsDTO | undefined;
  filters: Filters;
  set: (p: Partial<Filters>) => void;
  show?: ("project" | "department" | "employee" | "client")[];
}) {
  const ymd = (d: Date) => format(d, "yyyy-MM-dd");
  const preset = PRESETS.find((p) => { const [a, b] = p.range(); return ymd(a) === filters.from && ymd(b) === filters.to; })?.label ?? "Custom";
  const active = !!(filters.project || filters.department || filters.employee || filters.client);
  const pick = (key: keyof Filters) => (v: string) => set({ [key]: v === ALL ? "" : v });
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg bg-card shadow-card p-3 shadow-xs">
      <label className="grid gap-1 text-xs text-muted-foreground">Period
        <Select value={preset} onValueChange={(v) => { const p = PRESETS.find((x) => x.label === v); if (p) { const [a, b] = p.range(); set({ from: ymd(a), to: ymd(b) }); } }}>
          <SelectTrigger className="h-9 w-36"><SelectValue /></SelectTrigger>
          <SelectContent>{[...PRESETS.map((p) => p.label), "Custom"].map((l) => <SelectItem key={l} value={l} disabled={l === "Custom"}>{l}</SelectItem>)}</SelectContent>
        </Select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">From
        <Input type="date" className="h-9 w-40" value={filters.from} max={filters.to} onChange={(e) => e.target.value && set({ from: e.target.value })} />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">To
        <Input type="date" className="h-9 w-40" value={filters.to} min={filters.from} onChange={(e) => e.target.value && set({ to: e.target.value })} />
      </label>
      {show.includes("project") ? (
        <label className="grid gap-1 text-xs text-muted-foreground">Project
          <Select value={filters.project || ALL} onValueChange={pick("project")}>
            <SelectTrigger className="h-9 w-52"><SelectValue placeholder="All projects" /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All projects</SelectItem>{options?.projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}</SelectContent>
          </Select>
        </label>
      ) : null}
      {show.includes("department") ? (
        <label className="grid gap-1 text-xs text-muted-foreground">Department
          <Select value={filters.department || ALL} onValueChange={pick("department")}>
            <SelectTrigger className="h-9 w-48"><SelectValue placeholder="All departments" /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All departments</SelectItem>{options?.departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
          </Select>
        </label>
      ) : null}
      {show.includes("employee") ? (
        <label className="grid gap-1 text-xs text-muted-foreground">Employee
          <Select value={filters.employee || ALL} onValueChange={pick("employee")}>
            <SelectTrigger className="h-9 w-44"><SelectValue placeholder="Everyone" /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>Everyone</SelectItem>{options?.employees.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}{u.department ? ` · ${u.department}` : ""}</SelectItem>)}</SelectContent>
          </Select>
        </label>
      ) : null}
      {show.includes("client") && options?.clients.length ? (
        <label className="grid gap-1 text-xs text-muted-foreground">Client
          <Select value={filters.client || ALL} onValueChange={pick("client")}>
            <SelectTrigger className="h-9 w-44"><SelectValue placeholder="All clients" /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All clients</SelectItem>{options.clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
        </label>
      ) : null}
      {active ? <Button variant="ghost" size="sm" className="h-9" onClick={() => set({ project: "", department: "", employee: "", client: "" })}><FilterX className="size-4" /> Clear</Button> : null}
    </div>
  );
}

const DOWNLOADS = [
  { format: "xlsx", label: "Excel (.xlsx)", icon: FileSpreadsheet },
  { format: "pdf", label: "PDF", icon: FileText },
  { format: "csv", label: "CSV", icon: Sheet },
] as const;

/** Downloads the report on screen as Excel, PDF or CSV (same filters, every row, not just this page). */
export function DownloadReport({ view, query, disabled }: { view: string; query: string; disabled?: boolean }) {
  const sep = query ? "&" : "?";
  if (disabled) return <Button variant="outline" size="sm" disabled><Download className="size-4" /> Download</Button>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm"><Download className="size-4" /> Download <ChevronDown className="size-3.5 opacity-60" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {DOWNLOADS.map((d) => (
          <DropdownMenuItem key={d.format} asChild>
            <a href={`/api/reports/${view}${query}${sep}format=${d.format}`} download><d.icon className="size-4" /> {d.label}</a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A figure with its definition in a tooltip, so nobody has to guess what is counted. */
export function Stat({ label, value, sub, rule, tone, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; rule?: string; tone?: string; className?: string }) {
  return (
    <div className={cn("rounded-lg bg-card shadow-card p-4 shadow-xs", className)}>
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        {label}
        {rule ? (
          <Tooltip><TooltipTrigger asChild><button type="button" aria-label={`How ${label} is counted`} className="text-muted-foreground/70 hover:text-foreground"><Info className="size-3.5" /></button></TooltipTrigger><TooltipContent className="max-w-xs">{rule}</TooltipContent></Tooltip>
        ) : null}
      </p>
      <p className={cn("tabular mt-1 text-2xl font-semibold", tone)}>{value}</p>
      {sub ? <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p> : null}
    </div>
  );
}

/** Right-aligned numeric table cell content. */
export const num = "text-right tabular whitespace-nowrap";
