import { cn } from "@/lib/utils";
import { humanize, type ClientStatus, type ProjectStatus } from "@/lib/constants";

const STYLES: Record<ClientStatus, string> = {
  DRAFT: "border-slate-300 bg-slate-100 text-slate-700",
  PROSPECT: "border-sky-200 bg-sky-50 text-sky-700",
  ACTIVE: "border-emerald-200 bg-emerald-50 text-emerald-700",
  INACTIVE: "border-slate-200 bg-slate-100 text-slate-600",
  ARCHIVED: "border-amber-200 bg-amber-50 text-amber-700",
};

export function ClientStatusBadge({ status }: { status: ClientStatus }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", STYLES[status])}>{humanize(status)}</span>;
}

import { REQUIREMENT_STATUS_LABELS, type RequirementStatus } from "@/lib/constants";

const REQUIREMENT_STYLES: Record<RequirementStatus, string> = {
  INTERESTED: "border-slate-200 bg-slate-50 text-slate-700",
  REQUIREMENT_COLLECTED: "border-sky-200 bg-sky-50 text-sky-700",
  QUOTED: "border-violet-200 bg-violet-50 text-violet-700",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  NOT_PROCEEDING: "border-rose-200 bg-rose-50 text-rose-700",
};

export function RequirementStatusBadge({ status }: { status: RequirementStatus }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", REQUIREMENT_STYLES[status])}>{REQUIREMENT_STATUS_LABELS[status]}</span>;
}

const PROJECT_STAGE: Record<ProjectStatus, [string, string]> = {
  DRAFT: ["Project draft", "border-slate-200 bg-slate-100 text-slate-600"],
  HANDOVER_PENDING: ["Project: awaiting PM verification", "border-amber-200 bg-amber-50 text-amber-700"],
  PM_ACCEPTED: ["Project: verified by PM", "border-sky-200 bg-sky-50 text-sky-700"],
  PM_REJECTED: ["Project: rejected by PM", "border-rose-200 bg-rose-50 text-rose-700"],
  PLANNING: ["Project: planning", "border-violet-200 bg-violet-50 text-violet-700"],
  ACTIVE: ["Project: in progress", "border-emerald-200 bg-emerald-50 text-emerald-700"],
  ON_HOLD: ["Project: on hold", "border-orange-200 bg-orange-50 text-orange-700"],
  COMPLETED: ["Project: completed", "border-emerald-200 bg-emerald-50 text-emerald-700"],
  CANCELLED: ["Project: cancelled", "border-rose-200 bg-rose-50 text-rose-700"],
};

/**
 * Where the client stands for the people following it. A prospect is awaiting approval; once the Project Manager
 * approves it, it is Onboarded; after that it shows the stage of its latest project.
 */
export function ClientStageBadge({ status, latestProjectStatus }: { status: ClientStatus; latestProjectStatus?: ProjectStatus | null }) {
  if (status !== "ACTIVE") return <ClientStatusBadge status={status} />;
  const [label, style] = latestProjectStatus ? PROJECT_STAGE[latestProjectStatus] : ["Onboarded", STYLES.ACTIVE];
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", style)}>{label}</span>;
}
