import type { Attention } from "@/types/dto";

/**
 * Why a row counts on its sidebar badge. Same look as the "New" label on tickets; it goes away once the item is
 * opened, together with the badge count.
 */
const ATTENTION: Record<Attention, { label: string; title: string }> = {
  NEW: { label: "New", title: "Added since you last looked. Open it to clear." },
  ASSIGNED: { label: "New", title: "Assigned to you and not started yet." },
  CHANGES_REQUESTED: { label: "Changes requested", title: "Sent back to you with changes to make." },
  TO_REVIEW: { label: "To review", title: "Waiting for your review." },
  HANDOVER: { label: "Accept handover", title: "Waiting for you to accept or reject this project." },
  HANDOVER_REJECTED: { label: "Handover rejected", title: "Your handover came back. Open it to see why." },
  WORK_PLAN: { label: "Work plan", title: "A department work plan is waiting for you." },
};

export function AttentionBadge({ kind }: { kind: Attention }) {
  const a = ATTENTION[kind];
  return <span title={a.title} className="shrink-0 rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold tracking-wide whitespace-nowrap text-primary-foreground uppercase">{a.label}</span>;
}

/** Row highlight for an item with a label (same as new tickets). */
export const ATTENTION_ROW = "bg-primary/[0.05] shadow-[inset_3px_0_0_0_var(--color-primary)] hover:bg-primary/10";
