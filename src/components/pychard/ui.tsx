"use client";

import { format } from "date-fns";
import { AlertTriangle, CheckCircle2, CircleDashed, CircleDot, OctagonAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ProjectHealth, PychardProgress, StageStatus } from "@/types/pychard";

export const day = (iso: string | null | undefined) => (iso ? format(new Date(iso), "d MMM yyyy") : "—");
export const shortDay = (iso: string | null | undefined) => (iso ? format(new Date(iso), "d MMM") : "—");

export function Glass({ className, children, as: Tag = "section", ...rest }: { as?: "section" | "div" | "article"; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return <Tag className={cn("py-glass rounded-2xl", className)} {...rest}>{children}</Tag>;
}

export function PanelHead({ eyebrow, title, action, description }: { eyebrow?: string; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
      <div className="min-w-0">
        {eyebrow ? <p className="py-eyebrow">{eyebrow}</p> : null}
        <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
        {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Kpi({ label, value, hint, tone = "violet", className }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "violet" | "green" | "amber" | "red" | "blue" | "slate"; className?: string }) {
  const bar = { violet: "var(--py-active)", green: "var(--py-done)", amber: "var(--py-blocked)", red: "var(--py-late)", blue: "var(--py-blue)", slate: "var(--py-pending)" }[tone];
  return (
    <Glass as="div" className={cn("relative overflow-hidden px-5 py-4", className)}>
      <span aria-hidden className="absolute inset-y-4 left-0 w-[3px] rounded-r-full" style={{ background: bar }} />
      <p className="py-eyebrow">{label}</p>
      <p className="py-num mt-1.5 text-3xl font-semibold">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </Glass>
  );
}

/** Circular progress. `size` in px; the label sits in the middle. */
export function Ring({ percent, size = 112, stroke = 9, color = "var(--py-done)", label, sub }: { percent: number; size?: number; stroke?: number; color?: string; label?: React.ReactNode; sub?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${p}% complete`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.09} strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - p / 100)} className="transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="py-num text-2xl font-semibold">{label ?? `${p}%`}</span>
        {sub ? <span className="text-[11px] text-muted-foreground">{sub}</span> : null}
      </div>
    </div>
  );
}

/** A thin bar split into completed / in progress / pending, with blocked marked separately. */
export function ProgressBar({ p, className }: { p: PychardProgress; className?: string }) {
  const counted = Math.max(1, p.total - p.cancelled);
  const w = (n: number) => `${(n / counted) * 100}%`;
  return (
    <div className={cn("flex h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]", className)} aria-hidden>
      <span style={{ width: w(p.completed), background: "var(--py-done)" }} />
      <span style={{ width: w(p.inProgress), background: "var(--py-active)" }} />
    </div>
  );
}

const HEALTH: Record<ProjectHealth, { label: string; color: string; icon: typeof CheckCircle2 }> = {
  DELAYED: { label: "Delayed", color: "var(--py-late)", icon: OctagonAlert },
  AT_RISK: { label: "At risk", color: "var(--py-blocked)", icon: AlertTriangle },
  ON_TRACK: { label: "On track", color: "var(--py-done)", icon: CircleDot },
  NOT_STARTED: { label: "Not started", color: "var(--py-pending)", icon: CircleDashed },
  DONE: { label: "Closed", color: "var(--py-blue)", icon: CheckCircle2 },
  CANCELLED: { label: "Cancelled", color: "var(--py-pending)", icon: CircleDashed },
};

export function HealthBadge({ health, className }: { health: ProjectHealth; className?: string }) {
  const h = HEALTH[health];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", className)} style={{ color: h.color, borderColor: `color-mix(in oklch, ${h.color} 40%, transparent)`, background: `color-mix(in oklch, ${h.color} 12%, transparent)` }}>
      <h.icon className="size-3" /> {h.label}
    </span>
  );
}

export const STAGE_COLOR: Record<StageStatus, string> = { COMPLETED: "var(--py-done)", ACTIVE: "var(--py-active)", BLOCKED: "var(--py-blocked)", PENDING: "var(--py-pending)" };
const STAGE_LABEL: Record<StageStatus, string> = { COMPLETED: "Completed", ACTIVE: "In progress", BLOCKED: "Blocked", PENDING: "Not started" };

export function StageBadge({ status }: { status: StageStatus }) {
  const c = STAGE_COLOR[status];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium" style={{ color: c, borderColor: `color-mix(in oklch, ${c} 40%, transparent)` }}>
      {status === "BLOCKED" ? <AlertTriangle className="size-3" /> : <span className="size-1.5 rounded-full" style={{ background: c }} />}
      {STAGE_LABEL[status]}
    </span>
  );
}

/** Native select: follows the dark colour scheme and opens inside the themed page. */
export function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1", className)}>
      <span className="text-[11px] text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="px-5 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children ? <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{children}</p> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-2xl bg-foreground/[0.05] motion-reduce:animate-none", className)} />;
}

export function ErrorBox({ error, onRetry }: { error: Error & { status?: number }; onRetry?: () => void }) {
  return (
    <Glass className="px-6 py-10 text-center">
      <p className="font-medium">{error.status === 404 ? "Not found, or not available to you" : error.status === 403 ? "You don't have access to this" : "Couldn't load this"}</p>
      <p className="mt-1 text-sm text-muted-foreground">{error.status === 404 || error.status === 403 ? "Ask an administrator if you think you should." : error.message}</p>
      {onRetry && error.status !== 404 && error.status !== 403 ? <button type="button" onClick={onRetry} className="mt-4 text-sm text-primary underline-offset-4 hover:underline">Try again</button> : null}
    </Glass>
  );
}
