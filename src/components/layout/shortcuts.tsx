"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Keyboard, SquarePen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCurrentUser } from "@/components/providers/user-provider";
import { TicketFormDialog } from "@/components/tickets/ticket-form-dialog";
import { hasModule } from "@/lib/modules";
import { hasPermission } from "@/lib/permissions";
import { useNav } from "./app-rail";
import { OPEN_CALENDAR_EVENT, OPEN_SEARCH_EVENT } from "./events";

/** Typing in a field must never trigger a single-key shortcut. */
const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
};

function useIsMac() {
  const [mac, setMac] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the platform is only known in the browser
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return mac;
}

const titleBarButton = "hover:bg-background/70 hover:text-primary aria-expanded:bg-background/70 aria-expanded:text-primary";

/** Teams-style back and forward arrows, left of the search box. */
export function HistoryButtons() {
  const router = useRouter();
  return (
    <div className="hidden items-center sm:flex">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className={titleBarButton} aria-label="Back" onClick={() => router.back()}><ArrowLeft className="size-4.5 stroke-[1.75]" /></Button>
        </TooltipTrigger>
        <TooltipContent>Back (Alt+←)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className={titleBarButton} aria-label="Forward" onClick={() => router.forward()}><ArrowRight className="size-4.5 stroke-[1.75]" /></Button>
        </TooltipTrigger>
        <TooltipContent>Forward (Alt+→)</TooltipContent>
      </Tooltip>
    </div>
  );
}

/**
 * The title bar's quick actions and the app-wide keyboard shortcuts: raise a ticket from anywhere (like Teams'
 * "New chat"), switch apps with Alt+1…9, open the calendar, search and the shortcut list.
 */
export function QuickActions() {
  const router = useRouter();
  const user = useCurrentUser();
  const { pinned } = useNav();
  const mac = useIsMac();
  const [ticketOpen, setTicketOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const canRaise = hasPermission(user, "ticket:create") && hasModule(user.modules, "tickets");
  const canCalendar = hasModule(user.modules, "projects", "my-tasks", "tickets");
  const alt = mac ? "⌥" : "Alt";
  const mod = mac ? "⌘" : "Ctrl";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+. (Teams) or "?" shows the list.
      if ((e.ctrlKey || e.metaKey) && e.key === ".") { e.preventDefault(); setHelpOpen(true); return; }
      if (!typing(e) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === "?") { e.preventDefault(); setHelpOpen(true); return; }
      if (!typing(e) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === "/") { e.preventDefault(); window.dispatchEvent(new Event(OPEN_SEARCH_EVENT)); return; }
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      // e.code, because Option+digit types a symbol on a Mac.
      const n = /^Digit([1-9])$/.exec(e.code);
      if (n && !e.shiftKey) {
        const app = pinned[Number(n[1]) - 1];
        if (app) { e.preventDefault(); router.push(app.href); }
        return;
      }
      if (e.shiftKey && e.code === "KeyC" && canCalendar) { e.preventDefault(); window.dispatchEvent(new Event(OPEN_CALENDAR_EVENT)); return; }
      if (e.shiftKey && e.code === "KeyN" && canRaise) { e.preventDefault(); setTicketOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinned, router, canRaise, canCalendar]);

  const groups: { title: string; rows: [string[], string][] }[] = [
    {
      title: "General",
      rows: [
        [[mod, "K"], "Search"],
        [["/"], "Search"],
        ...(canRaise ? [[[alt, "Shift", "N"], "Raise a ticket"] as [string[], string]] : []),
        ...(canCalendar ? [[[alt, "Shift", "C"], "Open my calendar"] as [string[], string]] : []),
        [[mod, "."], "Show keyboard shortcuts"],
        [["?"], "Show keyboard shortcuts"],
      ],
    },
    {
      title: "Navigation",
      rows: [
        ...pinned.slice(0, 9).map((p, i) => [[alt, String(i + 1)], `Open ${p.label}`] as [string[], string]),
        [[alt, "←"], "Back"],
        [[alt, "→"], "Forward"],
      ],
    },
  ];

  return (
    <>
      {canRaise ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className={titleBarButton} aria-label="Raise a ticket" onClick={() => setTicketOpen(true)}>
              <SquarePen className="size-5 stroke-[1.75]" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Raise a ticket ({alt}+Shift+N)</TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className={`hidden md:inline-flex ${titleBarButton}`} aria-label="Keyboard shortcuts" onClick={() => setHelpOpen(true)}>
            <Keyboard className="size-5 stroke-[1.75]" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Keyboard shortcuts ({mod}+.)</TooltipContent>
      </Tooltip>

      {canRaise ? <TicketFormDialog open={ticketOpen} onOpenChange={setTicketOpen} onSaved={(t) => router.push(`/tickets/${t.id}`)} /> : null}

      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Keyboard className="size-5 text-primary" /> Keyboard shortcuts</DialogTitle>
            <DialogDescription>Work faster without the mouse. Single keys don&apos;t fire while you are typing in a field.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-5 sm:grid-cols-2">
            {groups.map((g) => (
              <div key={g.title}>
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{g.title}</p>
                <ul className="divide-y">
                  {g.rows.map(([keys, label], i) => (
                    <li key={i} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                      <span className="truncate">{label}</span>
                      <span className="flex shrink-0 gap-1">
                        {keys.map((k) => <kbd key={k} className="min-w-6 rounded border border-b-2 bg-muted px-1.5 py-0.5 text-center font-sans text-[11px] font-semibold">{k}</kbd>)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
