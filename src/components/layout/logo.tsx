import { cn } from "@/lib/utils";

/**
 * The WorkHub mark with its name. `inline` is the compact one-line form for the title bar; the name hides on
 * narrow screens and next to the app rail, where only the mark fits.
 */
export function Logo({ collapsed = false, inline = false, className }: { collapsed?: boolean; inline?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className={cn("flex shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-card", inline ? "size-7" : "size-8")}>
        <svg viewBox="0 0 24 24" className={inline ? "size-4" : "size-4.5"} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5 19V9" />
          <path d="M12 19V5" />
          <path d="M19 19v-7" />
        </svg>
      </span>
      {collapsed ? null : inline ? (
        <span className="hidden text-sm font-semibold whitespace-nowrap sm:inline lg:hidden xl:inline">
          Inbounderz <span className="font-normal text-muted-foreground">WorkHub</span>
        </span>
      ) : (
        <span className="leading-none">
          <span className="block text-[15px] font-semibold tracking-tight">Inbounderz</span>
          <span className="block text-[11px] font-medium tracking-wide text-primary uppercase">WorkHub</span>
        </span>
      )}
    </div>
  );
}
