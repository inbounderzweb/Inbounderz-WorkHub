"use client";

import { AlertTriangle, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PychardStage } from "@/types/pychard";
import { STAGE_COLOR } from "./ui";

/**
 * The 2D workflow: the same stages, statuses and progress as the 3D view, as plain accessible buttons.
 * Used for reduced motion, very low-end devices, people without the 3D permission, or by choice.
 */
export function StageRail({ stages, focus, selected, onSelect }: { stages: PychardStage[]; focus: number | null; selected: string | null; onSelect: (key: string) => void }) {
  return (
    <div className="flex h-full items-center overflow-x-auto px-6 py-8">
      <ol className="flex min-w-max items-start" aria-label="Workflow stages">
        {stages.map((s, i) => {
          const color = STAGE_COLOR[s.status];
          const isFocus = focus === i;
          return (
            <li key={s.key} className="flex items-start">
              <button
                type="button"
                onClick={() => onSelect(s.key)}
                aria-pressed={selected === s.key}
                aria-label={`${s.name}: ${s.progress.percent}% complete, ${s.status.toLowerCase()}`}
                className={cn("group flex w-32 flex-col items-center gap-2 rounded-xl px-2 py-3 text-center transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)]", (selected === s.key || isFocus) && "bg-foreground/[0.06]")}
              >
                <span
                  className={cn("relative flex size-14 items-center justify-center rounded-2xl border-2 transition-transform group-hover:scale-105 motion-reduce:transition-none", s.status === "PENDING" && "border-dashed")}
                  style={{ borderColor: color, background: `color-mix(in oklch, ${color} ${s.status === "PENDING" ? 6 : 18}%, transparent)`, boxShadow: s.status === "ACTIVE" ? `0 0 24px -4px ${color}` : undefined }}
                >
                  {s.status === "COMPLETED" ? <Check className="size-6" style={{ color }} /> : s.status === "BLOCKED" ? <AlertTriangle className="size-6" style={{ color }} /> : <span className="py-num text-sm font-semibold" style={{ color }}>{s.progress.percent}%</span>}
                </span>
                <span className="w-full truncate text-sm font-medium">{s.name}</span>
                <span className="text-[11px] text-muted-foreground">{s.terminal ? `${s.progress.percent}% of project` : `${s.progress.total} tasks · ${s.progress.pending} pending`}</span>
                {s.progress.blocked ? <span className="text-[11px] font-medium" style={{ color: "var(--py-blocked)" }}>{s.progress.blocked} blocked</span> : null}
              </button>
              {i < stages.length - 1 ? (
                <span aria-hidden className={cn("mt-10 h-0.5 w-10", s.status !== "COMPLETED" && "opacity-50")} style={{ background: s.status === "COMPLETED" ? "var(--py-done)" : s.status === "PENDING" ? "repeating-linear-gradient(90deg, var(--py-pending) 0 6px, transparent 6px 11px)" : "var(--py-active)" }} />
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
