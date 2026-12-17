"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { CheckCircle2, CircleAlert, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useCan, useCurrentUser } from "@/components/providers/user-provider";
import { api, fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ProjectDetailDTO } from "@/types/dto";

const ANCHOR = "close-project";
const scrollToPanel = () => document.getElementById(ANCHOR)?.scrollIntoView({ behavior: "smooth", block: "center" });

/** Bottom of the project page, for its manager: what is left, and the button that closes the project. */
export function ProjectClosePanel({ project, onClosed }: { project: ProjectDetailDTO; onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  const c = project.closure!;

  // Arriving from the reminder: the panel only exists once the project has loaded.
  useEffect(() => {
    if (window.location.hash === `#${ANCHOR}`) scrollToPanel();
  }, []);

  const rows = [
    { ok: !c.openTasks, text: c.openTasks ? `${c.openTasks} task(s) still open` : `No open tasks (${c.completedTasks} completed)` },
    { ok: !c.openTickets, text: c.openTickets ? `${c.openTickets} ticket(s) still open` : `No open tickets (${c.completedTickets} completed)` },
  ];

  return (
    <section id={ANCHOR} aria-label="Close project" className={cn("flex flex-col gap-4 rounded-lg bg-card shadow-card p-5 sm:flex-row sm:items-center sm:justify-between", c.ready && "border-2 border-primary")}>
      <div className="space-y-2">
        <h2 className="font-semibold">{c.ready ? "All work is done. Verify and close this project." : "Close project"}</h2>
        <ul className="space-y-1 text-sm">
          {rows.map((r) => (
            <li key={r.text} className="flex items-center gap-2">
              {r.ok ? <CheckCircle2 className="size-4 text-primary" /> : <CircleAlert className="size-4 text-amber-600" />}
              {r.text}
            </li>
          ))}
        </ul>
        {!c.ready && !c.openTasks && !c.openTickets ? <p className="text-sm text-muted-foreground">Nothing has been completed on this project yet.</p> : null}
      </div>
      <Button size="lg" disabled={!c.ready} onClick={() => setOpen(true)}><Lock /> Close project</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Close ${project.name}?`}
        description="Confirm you have checked the work. The project is marked Closed and no new tasks can be added. You can reopen it by changing its status in Edit."
        confirmLabel="Verified, close project"
        onConfirm={async () => {
          try {
            await api(`/api/projects/${project.id}`, { method: "PATCH", body: { status: "COMPLETED" } });
            toast.success("Project closed");
            onClosed();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "Couldn't close the project");
            onClosed();
            return false;
          }
        }}
      />
    </section>
  );
}

type Ready = { id: string; code: string; name: string };

/** Reminds a project's manager, once per browser session for each project, that it is waiting to be closed. */
export function CloseProjectReminder() {
  const me = useCurrentUser();
  const canManage = useCan("project:manage");
  const pathname = usePathname();
  const { data } = useSWR<Ready[]>(canManage ? "/api/projects/ready-to-close" : null, fetcher, { revalidateOnFocus: true });
  const key = `workhub.close-reminder.${me.id}`;
  const [dismissed, setDismissed] = useState<string[] | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read what was dismissed after hydration
    setDismissed(JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[]);
  }, [key]);

  const pending = dismissed ? (data ?? []).filter((p) => !dismissed.includes(p.id)) : [];
  if (!pending.length) return null;

  const dismiss = () => {
    const next = [...dismissed!, ...pending.map((p) => p.id)];
    sessionStorage.setItem(key, JSON.stringify(next));
    setDismissed(next);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && dismiss()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pending.length === 1 ? "A project is already done" : `${pending.length} projects are already done`}</DialogTitle>
          <DialogDescription>All tasks and tickets are completed. Please verify and close.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-60 space-y-2 overflow-y-auto">
          {pending.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <span className="min-w-0 truncate text-sm"><span className="font-mono text-xs text-muted-foreground">{p.code}</span> {p.name}</span>
              <Button asChild size="sm">
                <Link href={`/projects/${p.id}#${ANCHOR}`} onClick={() => { dismiss(); if (pathname === `/projects/${p.id}`) setTimeout(scrollToPanel, 200); }}>Verify and close</Link>
              </Button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={dismiss}>Remind me later</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
