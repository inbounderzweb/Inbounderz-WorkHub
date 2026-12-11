import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export function ImportantBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white", className)}>
      <AlertCircle className="size-3" aria-hidden /> Important
    </span>
  );
}
