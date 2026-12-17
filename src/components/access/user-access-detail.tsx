"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { format } from "date-fns";
import { ArrowLeft, Check, ChevronRight, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DetailSkeleton } from "@/components/shared/skeletons";
import { ErrorState } from "@/components/shared/states";
import { RoleBadge, UserStatusBadge } from "@/components/shared/badges";
import { ACCESS_SOURCE_LABELS } from "@/lib/access-rules";
import { api, fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { UserAccessDetailDTO, UserPermissionDTO } from "@/types/dto";
import { PERMISSION_GROUPS } from "./permission-groups";
import { ReasonDialog, type AccessChange } from "./reason-dialog";

type Effect = "allow" | "deny" | "inherit";

const stateText = (p: UserPermissionDTO) => `${ACCESS_SOURCE_LABELS[p.source]} (${p.allowed ? "allowed" : "not allowed"})`;

export function UserAccessDetail({ id }: { id: string }) {
  const { data: u, error, isLoading, mutate } = useSWR<UserAccessDetailDTO>(`/api/access/users/${id}`, fetcher);
  const [change, setChange] = useState<AccessChange | null>(null);

  if (error) return <div className="rounded-lg bg-card shadow-card"><ErrorState message={error.message} onRetry={() => mutate()} /></div>;
  if (isLoading || !u) return <DetailSkeleton />;

  const custom = u.permissions.filter((p) => p.override);

  async function send(method: "PUT" | "DELETE", body: Record<string, unknown>, done: string) {
    try {
      await api(`/api/access/users/${id}/permissions`, { method, body });
      await mutate();
      toast.success(done);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't change access");
      return false;
    }
  }

  function ask(p: UserPermissionDTO, effect: Effect) {
    const next = effect === "allow" ? "Individually granted (allowed)" : effect === "deny" ? "Individually restricted (not allowed)" : p.inRole ? "Role inherited (allowed)" : "Not assigned (not allowed)";
    setChange({
      title: effect === "allow" ? "Grant to this employee?" : effect === "deny" ? "Restrict for this employee?" : "Remove individual setting?",
      rows: [["Employee", u!.name], ["Permission", p.label], ["Current", stateText(p)], ["New", next]],
      confirmLabel: effect === "allow" ? "Grant" : effect === "deny" ? "Restrict" : "Remove",
      destructive: effect === "deny",
      allowExpiry: effect !== "inherit",
      onConfirm: (reason, expiresAt) => send("PUT", { permission: p.key, effect, reason, expiresAt }, "Access updated"),
    });
  }

  const resetAll = () =>
    setChange({
      title: "Reset individual settings?",
      rows: [["Employee", u.name], ["Current", `${custom.length} individual setting(s)`], ["New", "Role permissions only"]],
      confirmLabel: "Reset",
      destructive: true,
      onConfirm: (reason) => send("DELETE", { reason }, `${u.name} now follows their role`),
    });

  const facts: [string, string][] = [
    ["Department", u.department?.name ?? "—"],
    ["Heads", u.heads.join(", ") || "—"],
    ["Leads", u.leads.join(", ") || "—"],
    ["Projects", u.projects.join(", ") || "—"],
  ];

  return (
    <div className="space-y-4">
      <Link href="/settings?tab=access" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> User access
      </Link>

      <section className="rounded-lg bg-card shadow-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight">{u.name}</h1>
          <span className="font-mono text-sm text-muted-foreground">{u.employeeId}</span>
          {u.role ? <RoleBadge role={u.role.key} name={u.role.name} /> : null}
          <UserStatusBadge status={u.status} />
          {custom.some((p) => p.editable) ? <Button variant="outline" size="sm" className="ml-auto" onClick={resetAll}>Reset individual settings</Button> : null}
        </div>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">
          {u.permissions.filter((p) => p.allowed).length} of {u.permissions.length} permissions allowed ·{" "}
          {u.permissions.filter((p) => p.source === "ROLE").length} inherited ·{" "}
          {u.permissions.filter((p) => p.source === "GRANTED").length} individually granted ·{" "}
          {u.permissions.filter((p) => p.source === "RESTRICTED").length} individually restricted
        </p>
        {u.modules ? (
          <p className="mt-2 text-sm text-amber-700">Their department only opens these screens: {u.modules.join(", ") || "none"}. A grant here does not open other screens.</p>
        ) : null}
      </section>

      {PERMISSION_GROUPS.map((group) => {
        const items = u.permissions.filter((p) => group.prefix.some((x) => p.key.startsWith(x)));
        if (!items.length) return null;
        return (
          <details key={group.label} open={items.some((p) => p.override) || group === PERMISSION_GROUPS[0]} className="group overflow-hidden rounded-lg bg-card shadow-card">
            <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm font-semibold">
              <ChevronRight className="size-4 transition-transform group-open:rotate-90" />
              {group.label}
              <span className="font-normal text-muted-foreground">{items.filter((p) => p.allowed).length}/{items.length} allowed</span>
            </summary>
            <ul className="divide-y border-t">
              {items.map((p) => (
                <li key={p.key} className="flex flex-col gap-2 px-4 py-2.5 md:flex-row md:items-center">
                  <div className="flex min-w-0 flex-1 gap-3">
                    {p.allowed ? <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Allowed" /> : <Minus className="mt-0.5 size-4 shrink-0 text-muted-foreground/50" aria-label="Not allowed" />}
                    <div className="min-w-0">
                      <p className="text-sm">{p.label}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{p.key}</p>
                      {p.note ? <p className="text-xs text-muted-foreground">{p.note}</p> : null}
                      {p.override ? (
                        <p className="text-xs text-muted-foreground">
                          “{p.override.reason}” — {p.override.grantedBy}
                          {p.override.expiresAt ? ` · ends ${format(new Date(p.override.expiresAt), "d MMM yyyy")}` : ""}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <span className={cn("text-xs md:w-40", p.source === "GRANTED" && "font-medium text-primary", p.source === "RESTRICTED" && "font-medium text-destructive", (p.source === "ROLE" || p.source === "NONE") && "text-muted-foreground")}>
                    {ACCESS_SOURCE_LABELS[p.source]}
                  </span>
                  <div className="flex justify-end gap-1 md:w-44">
                    {p.editable ? (
                      <>
                        {p.override ? <Button variant="ghost" size="sm" onClick={() => ask(p, "inherit")}>Remove</Button> : null}
                        {p.allowed ? (
                          <Button variant="outline" size="sm" onClick={() => ask(p, "deny")}>Restrict</Button>
                        ) : (
                          <Button variant="outline" size="sm" onClick={() => ask(p, "allow")}>Grant</Button>
                        )}
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      {change ? <ReasonDialog change={change} onClose={() => setChange(null)} /> : null}
    </div>
  );
}
