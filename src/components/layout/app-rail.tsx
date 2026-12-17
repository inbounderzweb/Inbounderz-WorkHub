"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { MoreHorizontal } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCurrentUser } from "@/components/providers/user-provider";
import { fetcher } from "@/lib/http";
import { hasPermission } from "@/lib/permissions";
import { hasModule, modulesForHref } from "@/lib/modules";
import { cn } from "@/lib/utils";
import { NAV, navAllowed, type NavItem, type NavSection } from "./nav";

/** The nav sections this user may open, the "waiting on you" counts, and which page is current. */
export function useNav() {
  const pathname = usePathname();
  const user = useCurrentUser();
  // Items waiting on this user, per nav href. Refreshes every minute and when the tab regains focus.
  const { data: counts, mutate: refreshCounts } = useSWR<Record<string, number>>("/api/nav-counts", fetcher, { refreshInterval: 60_000, revalidateOnFocus: true });
  // Opening a record marks it seen; recount shortly after the page loads so the badge drops.
  useEffect(() => { const t = setTimeout(() => void refreshCounts(), 1500); return () => clearTimeout(t); }, [pathname, refreshCounts]);

  const sections: NavSection[] = NAV.map((s) => ({
    ...s,
    items: s.items.filter((i) => {
      if (!navAllowed(i, (p) => hasPermission(user, p))) return false;
      // Department module access: hide screens the user's department hasn't been given.
      const modules = modulesForHref(i.href);
      return !modules || hasModule(user.modules, ...modules);
    }),
  })).filter((s) => s.items.length);

  // The Review queue lives under /tickets, so "Tickets" must not light up on that page.
  const isActive = (href: string) => pathname === href || (pathname.startsWith(`${href}/`) && !(href === "/tickets" && pathname.startsWith("/tickets/reviews")));
  const count = (href: string) => counts?.[href] ?? 0;
  const pinned = sections.filter((s) => s.pinned).flatMap((s) => s.items);
  const more = sections.filter((s) => !s.pinned);
  return { pathname, sections, pinned, more, isActive, count };
}

function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span aria-label={`${count} waiting`} className={cn("flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-white ring-2 ring-shell", className)}>
      {count > 99 ? "99+" : count}
    </span>
  );
}

const railItemClass = (active: boolean) =>
  cn(
    "group relative flex h-14 w-full flex-col items-center justify-center gap-1 rounded-md text-[10px] leading-none text-shell-foreground transition-colors outline-none",
    "hover:bg-background/70 hover:text-primary focus-visible:bg-background/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    active ? "bg-background font-semibold text-primary shadow-card" : "font-medium"
  );

/** One app on the rail: icon over a one-word label, with a brand bar at the left edge when it is open. */
function RailLink({ item, active, count }: { item: NavItem; active: boolean; count: number }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link href={item.href} aria-current={active ? "page" : undefined} className={railItemClass(active)}>
          <span aria-hidden className={cn("absolute top-1/2 left-0 w-[3px] -translate-y-1/2 rounded-r-full bg-primary transition-all", active ? "h-6" : "h-0")} />
          <span className="relative">
            <item.icon className={cn("size-5", active ? "stroke-[2.25]" : "stroke-[1.75]")} />
            <CountBadge count={count} className="absolute -top-1.5 -right-2.5" />
          </span>
          <span className="max-w-full truncate px-0.5">{item.short ?? item.label}</span>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">{count > 0 ? `${item.label} (${count})` : item.label}</TooltipContent>
    </Tooltip>
  );
}

/** A labelled grid of apps, used by the "More" flyout and the phone menu. */
function AppGrid({ sections, isActive, count }: { sections: NavSection[]; isActive: (href: string) => boolean; count: (href: string) => number }) {
  return (
    <div className="space-y-4">
      {sections.map((s) => (
        <div key={s.label}>
          <p className="px-1 pb-1.5 text-xs font-semibold text-muted-foreground">{s.label}</p>
          <div className="grid grid-cols-3 gap-1">
            {s.items.map((i) => {
              const active = isActive(i.href);
              return (
                <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined}
                  className={cn("relative flex flex-col items-center gap-1.5 rounded-md px-1 py-2.5 text-center text-xs hover:bg-muted", active && "bg-accent font-semibold text-accent-foreground")}>
                  <span className="relative flex size-9 items-center justify-center rounded-md bg-brand-soft text-primary">
                    <i.icon className="size-4.5" />
                    <CountBadge count={count(i.href)} className="absolute -top-1.5 -right-1.5 ring-popover" />
                  </span>
                  <span className="line-clamp-2 leading-tight">{i.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Teams-style app rail: the everyday apps pinned, the rest under "More". Desktop only. */
export function AppRail() {
  const { pathname, pinned, more, isActive, count } = useNav();
  const [open, setOpen] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the flyout after navigating
  useEffect(() => setOpen(false), [pathname]);

  const moreItems = more.flatMap((s) => s.items);
  // An app opened from "More" shows on the rail while it is open, as in Teams.
  const opened = moreItems.find((i) => isActive(i.href));
  const moreCount = moreItems.filter((i) => i !== opened).reduce((n, i) => n + count(i.href), 0);

  return (
    <nav aria-label="Main" className="sticky top-12 hidden h-[calc(100dvh-3rem)] w-[68px] shrink-0 flex-col items-stretch gap-0.5 overflow-y-auto px-1 py-1 scrollbar-none lg:flex">
      {pinned.map((i) => <RailLink key={i.href} item={i} active={isActive(i.href)} count={count(i.href)} />)}
      {opened ? <RailLink item={opened} active count={count(opened.href)} /> : null}
      {more.length ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger className={railItemClass(open)} aria-label="More apps">
            <span className="relative">
              <MoreHorizontal className="size-5 stroke-[1.75]" />
              <CountBadge count={moreCount} className="absolute -top-1.5 -right-2.5" />
            </span>
            <span>More</span>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" sideOffset={6} className="w-80 p-3 shadow-flyout">
            <AppGrid sections={more} isActive={isActive} count={count} />
          </PopoverContent>
        </Popover>
      ) : null}
    </nav>
  );
}

/** Phone and tablet: the first pinned apps as a bottom tab bar, everything else under "More". */
export function MobileTabBar() {
  const { pathname, sections, pinned, isActive, count } = useNav();
  const [open, setOpen] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the sheet after navigating
  useEffect(() => setOpen(false), [pathname]);

  const tabs = pinned.slice(0, 4);
  const rest = sections.flatMap((s) => s.items).filter((i) => !tabs.includes(i));
  const restActive = rest.some((i) => isActive(i.href));
  const restCount = rest.reduce((n, i) => n + count(i.href), 0);
  const tab = (active: boolean) => cn("relative flex flex-1 flex-col items-center justify-center gap-1 text-[10px] leading-none", active ? "font-semibold text-primary" : "font-medium text-shell-foreground");

  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex h-16 border-t bg-shell pb-[env(safe-area-inset-bottom)] lg:hidden">
      {tabs.map((i) => {
        const active = isActive(i.href);
        return (
          <Link key={i.href} href={i.href} aria-current={active ? "page" : undefined} className={tab(active)}>
            <span aria-hidden className={cn("absolute top-0 h-[3px] rounded-b-full bg-primary transition-all", active ? "w-8" : "w-0")} />
            <span className="relative">
              <i.icon className={cn("size-5", active ? "stroke-[2.25]" : "stroke-[1.75]")} />
              <CountBadge count={count(i.href)} className="absolute -top-1.5 -right-2.5" />
            </span>
            <span className="max-w-full truncate px-0.5">{i.short ?? i.label}</span>
          </Link>
        );
      })}
      {rest.length ? (
        <button type="button" onClick={() => setOpen(true)} className={tab(restActive)} aria-label="More apps">
          <span className="relative">
            <MoreHorizontal className="size-5" />
            <CountBadge count={restCount} className="absolute -top-1.5 -right-2.5" />
          </span>
          <span>More</span>
        </button>
      ) : null}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[80dvh] gap-0 overflow-y-auto rounded-t-xl p-0">
          <SheetHeader className="border-b px-4 py-3">
            <SheetTitle>Apps</SheetTitle>
          </SheetHeader>
          <div className="p-3 pb-6">
            <AppGrid sections={sections.map((s) => ({ ...s, items: s.items.filter((i) => !tabs.includes(i)) })).filter((s) => s.items.length)} isActive={isActive} count={count} />
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
