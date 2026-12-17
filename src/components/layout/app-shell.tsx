"use client";

import Link from "next/link";
import { SWRConfig } from "swr";
import { UserProvider, type ClientUser } from "@/components/providers/user-provider";
import { AppRail, MobileTabBar } from "./app-rail";
import { Logo } from "./logo";
import { GlobalSearch } from "./global-search";
import { NotificationsMenu } from "./notifications-menu";
import { CalendarMenu } from "./calendar-menu";
import { HistoryButtons, QuickActions } from "./shortcuts";
import { hasModule, homeHref } from "@/lib/modules";
import { UserMenu } from "./user-menu";
import { PostReminders } from "./post-reminders";
import { CloseProjectReminder } from "@/components/projects/project-close";

/**
 * Teams-style frame: a slim title bar (brand, search, notifications, profile) over an app rail, with each page on
 * its own canvas. On phones the rail becomes a bottom tab bar.
 */
export function AppShell({ user, children }: { user: ClientUser; children: React.ReactNode }) {
  return (
    <UserProvider user={user}>
      <SWRConfig value={{ revalidateOnFocus: false, shouldRetryOnError: false }}>
        <div className="min-h-dvh bg-shell">
          <header className="sticky top-0 z-40 grid h-12 grid-cols-[auto_1fr_auto] items-center gap-2 bg-shell pr-2 pl-3 sm:pr-3 lg:pl-0">
            <Link href={homeHref(user.modules)} aria-label="Inbounderz WorkHub home" className="flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring lg:w-[68px] lg:justify-center xl:w-auto xl:justify-start xl:pl-[18px]">
              <Logo inline />
            </Link>
            <div className="flex min-w-0 items-center justify-center gap-1">
              <HistoryButtons />
              <GlobalSearch />
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <QuickActions />
              {hasModule(user.modules, "projects", "my-tasks", "tickets") ? <CalendarMenu /> : null}
              {hasModule(user.modules, "notifications") ? <NotificationsMenu /> : null}
              <UserMenu />
            </div>
          </header>

          <div className="flex">
            <AppRail />
            <main className="min-h-[calc(100dvh-3rem)] min-w-0 flex-1 bg-background lg:rounded-tl-lg lg:border-t lg:border-l">
              {/* Full width like Teams; capped only on very large screens so lines stay readable. */}
              <div className="mx-auto w-full max-w-[1920px] px-4 pt-5 pb-24 sm:px-5 lg:px-6 lg:pb-8 2xl:px-8">{children}</div>
            </main>
          </div>

          <MobileTabBar />
        </div>
        {hasModule(user.modules, "projects") ? <><CloseProjectReminder /><PostReminders /></> : null}
      </SWRConfig>
    </UserProvider>
  );
}
