"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DataPagination } from "@/components/shared/data-pagination";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { TableSkeleton } from "@/components/shared/skeletons";
import { RoleBadge, UserStatusBadge } from "@/components/shared/badges";
import { useCurrentUser } from "@/components/providers/user-provider";
import { useDebounce } from "@/hooks/use-debounce";
import { useDepartmentOptions } from "@/hooks/use-options";
import { api, fetcher, qs } from "@/lib/http";
import { ROLE_KEYS, ROLE_META } from "@/lib/constants";
import type { UserAccessListDTO, UserAccessRowDTO } from "@/types/dto";
import { ReasonDialog, type AccessChange } from "./reason-dialog";

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <Select value={value || "__all"} onValueChange={(v) => onChange(v === "__all" ? "" : v)}>
      <SelectTrigger className="w-full sm:w-44" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__all">{label}: all</SelectItem>
        {options.map(([v, text]) => (
          <SelectItem key={v} value={v}>{text}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function UserAccessPanel() {
  const me = useCurrentUser();
  const [filters, setFilters] = useState({ q: "", department: "", role: "", status: "", custom: "" });
  const [page, setPage] = useState(1);
  const [change, setChange] = useState<AccessChange | null>(null);
  const search = useDebounce(filters.q, 300);
  const { data: departments } = useDepartmentOptions();
  const { data, error, isLoading, mutate } = useSWR<UserAccessListDTO>(`/api/access/users${qs({ ...filters, q: search, page, pageSize: 15 })}`, fetcher, { keepPreviousData: true });

  const set = (key: keyof typeof filters) => (value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  function reset(u: UserAccessRowDTO) {
    setChange({
      title: "Reset individual settings?",
      rows: [["Employee", u.name], ["Current", `${u.customCount} individual setting(s)`], ["New", "Role permissions only"]],
      confirmLabel: "Reset",
      destructive: true,
      onConfirm: async (reason) => {
        try {
          await api(`/api/access/users/${u.id}/permissions`, { method: "DELETE", body: { reason } });
          await mutate();
          toast.success(`${u.name} now follows their role`);
          return true;
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Couldn't reset access");
          return false;
        }
      },
    });
  }

  return (
    <div className="space-y-4">
      {data ? (
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border lg:grid-cols-4">
          {([["Total employees", data.summary.employees], ["Roles", data.summary.roles], ["Employees with custom access", data.summary.customUsers], ["Access changes, last 7 days", data.summary.recentChanges]] as const).map(([label, value]) => (
            <div key={label} className="bg-card px-4 py-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="tabular text-xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:flex-wrap">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={filters.q} onChange={(e) => set("q")(e.target.value)} placeholder="Search name, email or ID…" className="pl-8" aria-label="Search employees" />
          </div>
          <Filter label="Department" value={filters.department} onChange={set("department")} options={(departments ?? []).map((d) => [d.id, d.name])} />
          <Filter label="Role" value={filters.role} onChange={set("role")} options={ROLE_KEYS.map((r) => [r, ROLE_META[r].name])} />
          <Filter label="Status" value={filters.status} onChange={set("status")} options={[["ACTIVE", "Active"], ["INACTIVE", "Inactive"]]} />
          <Filter label="Custom access" value={filters.custom} onChange={set("custom")} options={[["yes", "Has custom access"], ["no", "Role only"]]} />
        </div>
        {error ? (
          <ErrorState message={error.message} onRetry={() => mutate()} />
        ) : isLoading && !data ? (
          <TableSkeleton rows={8} cols={5} />
        ) : !data?.items.length ? (
          <EmptyState icon={Users} title="No employees match" />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead className="pl-4">Employee</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden md:table-cell">Department</TableHead>
                  <TableHead>Access type</TableHead>
                  <TableHead className="hidden lg:table-cell">Account</TableHead>
                  <TableHead className="pr-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="pl-4">
                      <p className="text-sm font-medium">{u.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{u.employeeId}</p>
                    </TableCell>
                    <TableCell>{u.role ? <RoleBadge role={u.role.key} name={u.role.name} /> : "—"}</TableCell>
                    <TableCell className="hidden text-sm md:table-cell">{u.department?.name ?? "—"}</TableCell>
                    <TableCell className="text-sm">{u.customCount ? `Custom (${u.customCount})` : <span className="text-muted-foreground">Role only</span>}</TableCell>
                    <TableCell className="hidden lg:table-cell"><UserStatusBadge status={u.status} /></TableCell>
                    <TableCell className="pr-4 text-right whitespace-nowrap">
                      {u.customCount && u.id !== me.id && u.role?.key !== "SUPER_ADMIN" ? (
                        <Button variant="ghost" size="sm" onClick={() => reset(u)}>Reset</Button>
                      ) : null}
                      <Button variant="outline" size="sm" asChild>
                        <Link href={`/settings/access/${u.id}`}>{u.id === me.id || u.role?.key === "SUPER_ADMIN" ? "View" : "Manage"}</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <DataPagination page={data.page} pageSize={data.pageSize} total={data.total} totalPages={data.totalPages} onPageChange={setPage} label="employees" />
          </>
        )}
      </div>
      {change ? <ReasonDialog change={change} onClose={() => setChange(null)} /> : null}
    </div>
  );
}
