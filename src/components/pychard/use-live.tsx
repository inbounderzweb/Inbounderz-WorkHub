"use client";

import { useEffect, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { cn } from "@/lib/utils";
import type { LiveSignal } from "@/types/pychard";

export type LiveState = "connecting" | "live" | "offline";

/**
 * Live updates over Server-Sent Events. The stream only says "project X changed"; this hook then
 * re-fetches the Pychard data on screen through the normal APIs (so permissions apply as usual).
 *
 * The browser's EventSource reconnects by itself (the server sets the delay). Changes arriving close
 * together are batched into one refresh, and the connection is closed when the component unmounts.
 */
export function usePychardLive(project?: string): LiveState {
  const { mutate } = useSWRConfig();
  const [state, setState] = useState<LiveState>("connecting");
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no live updates in this browser
      setState("offline");
      return;
    }
    const es = new EventSource(`/api/pychard/live${project ? `?project=${project}` : ""}`);
    const refresh = (signal: LiveSignal) => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        void mutate((key) => {
          if (typeof key !== "string") return false;
          if (key.startsWith("/api/pychard/workload")) return signal.workload;
          if (!key.startsWith("/api/pychard/") || key.startsWith("/api/pychard/live")) return false;
          // A project page only needs to refresh when its own project changed.
          const m = key.match(/^\/api\/pychard\/projects\/([a-f\d]{24})/i);
          return m ? signal.projects.includes(m[1]) : true;
        });
      }, 800);
    };
    es.addEventListener("ready", () => setState("live"));
    es.addEventListener("change", (e) => {
      try { refresh(JSON.parse((e as MessageEvent).data) as LiveSignal); } catch { /* ignore a malformed event */ }
    });
    es.onerror = () => setState(es.readyState === EventSource.CLOSED ? "offline" : "connecting");
    es.onopen = () => setState("live");
    return () => {
      es.close();
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [project, mutate]);

  return state;
}

export function LiveBadge({ state }: { state: LiveState }) {
  const label = state === "live" ? "Live" : state === "connecting" ? "Connecting" : "Offline";
  const color = state === "live" ? "var(--py-done)" : state === "connecting" ? "var(--py-blocked)" : "var(--py-pending)";
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground" role="status" aria-live="polite">
      <span className={cn("size-2 rounded-full", state === "live" && "py-live-dot")} style={{ background: color }} />
      {label}
    </span>
  );
}
