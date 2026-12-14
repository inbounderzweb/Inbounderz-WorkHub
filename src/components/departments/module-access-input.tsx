"use client";

import useSWR from "swr";
import { Bell, Briefcase, Building2, BadgeCheck, CheckSquare, FileBarChart, FolderKanban, Gauge, LayoutDashboard, ListChecks, Orbit, Ticket, Users, type LucideIcon } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { PYCHARD_ENABLED } from "@/lib/features";
import { APP_MODULES, MODULE_KEYS, type ModuleKey } from "@/lib/modules";
import { fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";

const ICONS: Record<ModuleKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  "my-tasks": CheckSquare,
  tickets: Ticket,
  clients: Briefcase,
  projects: FolderKanban,
  "all-tasks": ListChecks,
  employees: Users,
  departments: Building2,
  "job-roles": BadgeCheck,
  pychard: Orbit,
  reports: FileBarChart,
  workload: Gauge,
  notifications: Bell,
};

/** Live role → permission matrix (Super Admin only, which is who sees this picker). */
type RoleRow = { key: string; name: string; permissions: { key: string }[] };

/** Roles (other than Super Admin, who is never restricted) whose permissions let them open the module. */
function rolesFor(permission: string | null, roles: RoleRow[] | undefined): string[] | null {
  if (!roles) return null;
  const others = roles.filter((r) => r.key !== "SUPER_ADMIN");
  if (!permission) return others.map((r) => r.name);
  return others.filter((r) => r.permissions.some((p) => p.key === permission)).map((r) => r.name);
}

/** Checkbox grid of dashboard modules a department's employees can see. */
export function ModuleAccessInput({ id, value, onChange, invalid }: { id?: string; value: ModuleKey[]; onChange: (v: ModuleKey[]) => void; invalid?: boolean }) {
  const set = new Set(value);
  const { data: roles } = useSWR<RoleRow[]>("/api/roles", fetcher);
  const roleCount = roles ? roles.filter((r) => r.key !== "SUPER_ADMIN").length : 0;
  const toggle = (k: ModuleKey, on: boolean) => onChange(MODULE_KEYS.filter((x) => (x === k ? on : set.has(x))));
  const all = set.size === MODULE_KEYS.length;

  return (
    <div id={id} className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span aria-live="polite">
          {set.size} of {MODULE_KEYS.length} modules selected
        </span>
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={all} onClick={() => onChange([...MODULE_KEYS])}>
            Select all
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={!set.size} onClick={() => onChange([])}>
            Clear
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Ticking a module only shows it to people whose <span className="font-medium text-foreground">role</span> already allows it. To give a role more access, change it in Settings → Roles.
      </p>
      <div className={cn("grid gap-2 sm:grid-cols-2", invalid && "rounded-lg ring-1 ring-destructive")} role="group" aria-label="Module access">
        {APP_MODULES.filter((m) => PYCHARD_ENABLED || m.key !== "pychard").map((m) => {
          const Icon = ICONS[m.key];
          const checked = set.has(m.key);
          const inputId = `module-${m.key}`;
          return (
            <label
              key={m.key}
              htmlFor={inputId}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50",
                checked && "border-primary/50 bg-primary/5 hover:bg-primary/10"
              )}
            >
              <Checkbox id={inputId} checked={checked} onCheckedChange={(v) => toggle(m.key, v === true)} className="mt-0.5" />
              <Icon className={cn("mt-0.5 size-4 shrink-0", checked ? "text-primary" : "text-muted-foreground")} aria-hidden />
              <span className="min-w-0 space-y-0.5">
                <span className="block text-sm leading-none font-medium">{m.label}</span>
                <span className="block text-xs text-muted-foreground">{m.description}</span>
                <RoleHint names={rolesFor(m.permission, roles)} total={roleCount} />
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function RoleHint({ names, total }: { names: string[] | null; total: number }) {
  if (!names) return null;
  if (names.length === total) return <span className="block text-[11px] text-muted-foreground/80">All roles</span>;
  if (!names.length) return <span className="block text-[11px] font-medium text-amber-600 dark:text-amber-400">No role besides Super Admin can open this</span>;
  return <span className="block text-[11px] font-medium text-amber-600 dark:text-amber-400">Only: {names.join(", ")}</span>;
}
