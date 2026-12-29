"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { FilterX } from "lucide-react";
import { useCan } from "@/components/providers/user-provider";
import { useEmployeeOptions } from "@/hooks/use-options";
import { qs } from "@/lib/http";
import { Field } from "./ui";

export const FILTER_KEYS = ["from", "to", "project", "department", "employee", "status"] as const;
export type PychardFilters = Record<(typeof FILTER_KEYS)[number], string>;

/** Filters live in the URL, so a refresh, a shared link or a drill-down keeps them. */
export function usePychardFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ""])) as PychardFilters, [params]);
  const set = useCallback((patch: Partial<PychardFilters>) => {
    const next = { ...filters, ...patch };
    router.replace(`${pathname}${qs(next)}`, { scroll: false });
  }, [filters, pathname, router]);
  const query = qs(filters);
  return { filters, set, query, active: FILTER_KEYS.some((k) => filters[k]) };
}

/** `?from=…&to=…` carried into drill-down links. */
export const keepRange = (f: PychardFilters) => qs({ from: f.from, to: f.to });

export function FilterBar({ options, show = FILTER_KEYS }: { options?: { projects: { id: string; code: string; name: string }[]; departments: { id: string; name: string }[] }; show?: readonly (typeof FILTER_KEYS)[number][] }) {
  const { filters, set, active } = usePychardFilters();
  const canListPeople = useCan("employee:read");
  const { data: people } = useEmployeeOptions({ status: "ACTIVE" }, canListPeople && show.includes("employee"));
  const has = (k: (typeof FILTER_KEYS)[number]) => show.includes(k);

  return (
    <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
      {has("from") ? (
        <Field label="From"><input type="date" className="py-field" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} /></Field>
      ) : null}
      {has("to") ? (
        <Field label="To"><input type="date" className="py-field" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} /></Field>
      ) : null}
      {has("project") && options ? (
        <Field label="Project" className="w-48">
          <select className="py-field" value={filters.project} onChange={(e) => set({ project: e.target.value })}>
            <option value="">All projects</option>
            {options.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </Field>
      ) : null}
      {has("department") && options ? (
        <Field label="Department" className="w-48">
          <select className="py-field" value={filters.department} onChange={(e) => set({ department: e.target.value })}>
            <option value="">All departments</option>
            {options.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      ) : null}
      {has("employee") && canListPeople ? (
        <Field label="Employee" className="w-48">
          <select className="py-field" value={filters.employee} onChange={(e) => set({ employee: e.target.value })}>
            <option value="">Everyone</option>
            {(people ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      ) : null}
      {has("status") ? (
        <Field label="Status" className="w-40">
          <select className="py-field" value={filters.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">All statuses</option>
            <option value="OPEN">Open projects</option>
            <option value="PLANNING">Planning</option>
            <option value="ACTIVE">Active</option>
            <option value="ON_HOLD">On hold</option>
            <option value="COMPLETED">Closed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </Field>
      ) : null}
      {active ? (
        <button type="button" onClick={() => set(Object.fromEntries(FILTER_KEYS.map((k) => [k, ""])))} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground hover:bg-foreground/5 hover:text-foreground">
          <FilterX className="size-4" /> Clear
        </button>
      ) : null}
    </div>
  );
}
