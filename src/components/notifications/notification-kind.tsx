import { cn } from "@/lib/utils";

/** Tells an action the recipient must take apart from information they only need to know. */
export function NotificationKind({ actionable }: { actionable?: boolean }) {
  return (
    <span className={cn("shrink-0 rounded-full border px-1.5 py-px text-[10px] font-medium", actionable ? "border-amber-300 bg-amber-50 text-amber-800" : "border-sky-200 bg-sky-50 text-sky-700")}>
      {actionable ? "Action needed" : "FYI"}
    </span>
  );
}
