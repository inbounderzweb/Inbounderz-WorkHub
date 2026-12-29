"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { ArrowLeft, Box, Expand, ExternalLink, LayoutList, Minimize, RotateCcw, Settings2, Users } from "lucide-react";
import { fetcher } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { PychardStage, PychardWorkspaceDTO } from "@/types/pychard";
import { DepartmentCard } from "./dept-card";
import { ActivityFeed } from "./activity-feed";
import { ImpactPanel, MilestonesPanel, StageDetail, StageSettingsDialog } from "./stage-panels";
import { StageRail } from "./stage-rail";
import { LiveBadge, usePychardLive } from "./use-live";
import { day, ErrorBox, Glass, HealthBadge, ProgressBar, Ring, Skeleton, STAGE_COLOR, StageBadge } from "./ui";
import { ThemeToggle } from "./theme";

// The canvas renderer loads only here, only in the browser, only when the 3D view is shown.
const WorkflowScene = dynamic(() => import("./scene/workflow-scene"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading 3D view…</div>,
});

function subscribeMotion(cb: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const useReducedMotion = () => useSyncExternalStore(subscribeMotion, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => false);

/** Canvas 2D available, and the device isn't a very low-end one. Checked once in the browser. */
function canRender3D(): boolean {
  try {
    const ok = !!document.createElement("canvas").getContext("2d");
    const weak = (navigator.hardwareConcurrency ?? 4) <= 2;
    return ok && !weak;
  } catch {
    return false;
  }
}
/**
 * Full screen for one element. Uses the browser's Fullscreen API; where it is missing or refused (some phones,
 * embedded browsers) the same element is stretched over the page instead, so there is always a way in and out.
 * Esc, the Exit button, or leaving the page all end it.
 */
function useFullscreen(ref: React.RefObject<HTMLElement | null>) {
  const [native, setNative] = useState(false);
  const [covering, setCovering] = useState(false);
  useEffect(() => {
    const onChange = () => setNative(!!ref.current && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [ref]);
  useEffect(() => {
    if (!covering) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setCovering(false); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [covering]);
  const enter = useCallback(async () => {
    try {
      if (!ref.current?.requestFullscreen) throw new Error("unsupported");
      await ref.current.requestFullscreen({ navigationUI: "hide" });
    } catch {
      setCovering(true);
    }
  }, [ref]);
  const exit = useCallback(async () => {
    setCovering(false);
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  }, []);
  return { active: native || covering, covering, enter, exit };
}

const noop = () => () => {};
const useCan3D = () => useSyncExternalStore(noop, canRender3D, () => false);

/** One scroll "chapter" per stage. Scrolling through them moves the camera stage by stage. */
function Chapter({ stage, index, active, onSelect, register }: { stage: PychardStage; index: number; active: boolean; onSelect: () => void; register: (el: HTMLElement | null, i: number) => void }) {
  return (
    <article ref={(el) => register(el, index)} className={cn("py-glass py-glass-hover rounded-2xl p-5 transition-opacity duration-500 motion-reduce:transition-none", active ? "opacity-100" : "opacity-55")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="py-eyebrow">Stage {index + 1}</p>
          <h3 className="mt-0.5 text-lg font-semibold tracking-tight">{stage.name}</h3>
        </div>
        <StageBadge status={stage.status} />
      </div>
      <div className="mt-4 flex items-center gap-4">
        <Ring percent={active ? stage.progress.percent : 0} size={64} stroke={6} color={STAGE_COLOR[stage.status === "PENDING" ? "ACTIVE" : stage.status]} label={<span className="text-sm">{stage.progress.percent}%</span>} />
        <dl className="grid flex-1 grid-cols-3 gap-2 text-center text-xs">
          <div><dd className="py-num text-base font-semibold">{stage.progress.total}</dd><dt className="text-muted-foreground">Tasks</dt></div>
          <div><dd className="py-num text-base font-semibold">{stage.progress.pending}</dd><dt className="text-muted-foreground">Pending</dt></div>
          <div><dd className="py-num text-base font-semibold" style={{ color: stage.progress.blocked ? "var(--py-blocked)" : undefined }}>{stage.progress.blocked}</dd><dt className="text-muted-foreground">Blocked</dt></div>
        </dl>
      </div>
      {/* Contribution details appear as the chapter comes into focus. */}
      {active ? (
        <div className="py-rise mt-4 space-y-2 text-sm">
          {stage.departments.length ? (
            <div className="flex flex-wrap gap-1.5">{stage.departments.map((d) => <span key={d.id} className="rounded-full border border-border px-2 py-0.5 text-[11px]" style={{ borderColor: `color-mix(in oklch, ${d.color} 50%, transparent)` }}>{d.name}</span>)}</div>
          ) : !stage.terminal ? <p className="text-xs text-muted-foreground">No department has work here yet.</p> : null}
          {stage.people.length ? <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Users className="size-3.5" />{stage.people.map((p) => p.name).join(", ")}</p> : null}
          {stage.expectedCompletion ? <p className="text-xs text-muted-foreground">Expected completion {day(stage.expectedCompletion)}</p> : null}
        </div>
      ) : null}
      <button type="button" onClick={onSelect} className="mt-4 text-sm text-primary hover:underline">{stage.terminal ? "About this stage" : "View tasks"}</button>
    </article>
  );
}

/**
 * Which department the card shows while only hovering. The first one opens at once; switching to another needs the
 * cursor to rest on it for a moment, and closing waits a little, so the cursor can travel to the card (on the other
 * side of the view) without the card changing or vanishing on the way. While the cursor is on the card it stays.
 */
function useHoverCard() {
  const [shown, setShown] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const onCard = useRef(false);
  const show = useCallback((id: string | null) => { current.current = id; setShown(id); }, []);
  const hover = useCallback((id: string | null) => {
    window.clearTimeout(timer.current);
    if (onCard.current || id === current.current) return;
    if (!current.current && id) { show(id); return; }
    timer.current = window.setTimeout(() => { if (!onCard.current) show(id); }, id ? 300 : 700);
  }, [show]);
  const enterCard = useCallback(() => { onCard.current = true; window.clearTimeout(timer.current); }, []);
  const leaveCard = useCallback(() => {
    onCard.current = false;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => show(null), 500);
  }, [show]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { shown, hover, enterCard, leaveCard };
}

export function PychardWorkspace({ id }: { id: string }) {
  const live = usePychardLive(id);
  const { data, error, mutate } = useSWR<PychardWorkspaceDTO>(`/api/pychard/projects/${id}`, fetcher);
  const reducedMotion = useReducedMotion();
  const can3D = useCan3D();
  const [prefer, setPrefer] = useState<"3d" | "2d" | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [unstagedOpen, setUnstagedOpen] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [pinned, setPinned] = useState<string | null>(null);
  const [sideOf, setSideOf] = useState<Record<string, "left" | "right">>({});
  const card = useHoverCard();
  /** A person clicked in the 3D view, highlighted in their department's card. */
  const [person, setPerson] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [visible, setVisible] = useState(true);
  const stageBox = useRef<HTMLDivElement>(null);
  const chapters = useRef<(HTMLElement | null)[]>([]);

  const allowed3D = !!data?.can.view3d && can3D;
  // Reduced motion starts in 2D; anyone can switch.
  const mode: "3d" | "2d" = allowed3D ? (prefer ?? (reducedMotion ? "2d" : "3d")) : "2d";
  const stages = useMemo(() => data?.stages ?? [], [data]);

  // Stop drawing the 3D scene while it is off screen.
  useEffect(() => {
    const el = stageBox.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, [data]);

  const fs = useFullscreen(stageBox);
  const fullscreen = fs.active;

  // Scroll-driven journey: each chapter, when it reaches the middle of the screen, focuses its stage.
  useEffect(() => {
    if (!stages.length) return;
    let cleanup = () => {};
    let cancelled = false;
    void (async () => {
      const { default: gsap } = await import("gsap");
      const { ScrollTrigger } = await import("gsap/ScrollTrigger");
      if (cancelled) return;
      gsap.registerPlugin(ScrollTrigger);
      const triggers = chapters.current.slice(0, stages.length).map((el, i) => el ? ScrollTrigger.create({
        trigger: el,
        start: "top 60%",
        end: "bottom 40%",
        onToggle: (self) => { if (self.isActive) setFocus(i); },
      }) : null);
      cleanup = () => triggers.forEach((t) => t?.kill());
    })();
    return () => { cancelled = true; cleanup(); };
  }, [stages.length]);

  const register = useCallback((el: HTMLElement | null, i: number) => { chapters.current[i] = el; }, []);
  const select = useCallback((key: string) => {
    setSelected(key);
    const i = stages.findIndex((s) => s.key === key);
    if (i >= 0) setFocus(i);
  }, [stages]);

  if (error) return <ErrorBox error={error} onRetry={() => mutate()} />;
  if (!data) return <div className="space-y-4"><Skeleton className="h-40" /><Skeleton className="h-[60vh]" /></div>;
  const p = data.project;
  const selectedStage = stages.find((s) => s.key === selected) ?? null;
  const activeId = pinned ?? card.shown;
  const activeDept = data.departments.find((d) => d.id === activeId) ?? null;
  // The card opens on the opposite side from its department, so it never covers it (also while pinned).
  const cardSide: "left" | "right" = sideOf[activeId ?? ""] === "right" ? "left" : "right";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link href="/pychard" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Pychard overview</Link>
        <ThemeToggle />
      </div>

      <Glass as="div" className="flex flex-col gap-5 p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-2">
          <p className="py-eyebrow">{p.code} · {p.status === "COMPLETED" ? "Closed" : p.status.replace("_", " ").toLowerCase()}</p>
          <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{p.name}</h1><HealthBadge health={p.health} /></div>
          <p className="text-sm text-muted-foreground">{p.reasons.join(" · ")}</p>
          <p className="text-sm text-muted-foreground">
            {p.manager ? <>Managed by <span className="text-foreground">{p.manager.name}</span> · </> : null}
            {day(p.startDate)} → {day(p.endDate)} · {p.memberCount} people{p.budget != null ? ` · Budget ${new Intl.NumberFormat(undefined, { style: "currency", currency: p.currency, maximumFractionDigits: 0 }).format(p.budget)}` : ""}
          </p>
          <div className="flex flex-wrap gap-1.5">{p.departments.map((d) => <span key={d.id} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px]"><span className="size-1.5 rounded-full" style={{ background: d.color }} />{d.name}</span>)}</div>
        </div>
        <div className="flex items-center gap-5">
          <Ring percent={p.progress.percent} sub={`${p.progress.completed}/${p.progress.total - p.progress.cancelled} tasks`} />
          <div className="flex flex-col items-end gap-2">
            <LiveBadge state={live} />
            <Link href={`/projects/${p.id}`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">Open project <ExternalLink className="size-3" /></Link>
            {data.can.manageStages && data.can.manageThisProject ? (
              <button type="button" onClick={() => setSettingsOpen(true)} className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><Settings2 className="size-3.5" /> Configure stages</button>
            ) : null}
          </div>
        </div>
      </Glass>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* The visual stays in view while the chapters scroll past. */}
        <div className="lg:sticky lg:top-20 lg:self-start">
          <div ref={stageBox} onPointerLeave={() => card.hover(null)} className={cn("dark py-dark-island py-glass relative overflow-hidden rounded-2xl bg-[#0b0d24]", fs.covering ? "fixed inset-0 z-[70] h-dvh w-screen rounded-none" : fullscreen ? "h-dvh w-screen rounded-none" : "h-[64vh] min-h-[420px]")} role="region" aria-label={`Workflow of ${p.name}`}>
            {mode === "3d" ? (
              <WorkflowScene
                health={p.health} percent={p.progress.percent} stages={stages} departments={data.departments}
                activeDept={activeId} focusStage={focus === null ? null : stages[focus]?.key ?? null} selectedStage={selected}
                onAim={(id, side) => { if (id) setSideOf((m) => (m[id] === side ? m : { ...m, [id]: side })); card.hover(id); }}
                onPin={(id) => { setPerson(null); setPinned((cur) => { const target = id ?? card.shown; return !target || cur === target ? null : target; }); }}
                onPickPerson={(uid, dept) => { setPinned(dept); setPerson(uid); }}
                onSelectStage={select}
                resetKey={resetKey} reducedMotion={reducedMotion} paused={!visible}
              />
            ) : (
              <StageRail stages={stages} focus={focus} selected={selected} onSelect={select} />
            )}
            {fullscreen ? (
              <div className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-3 rounded-xl border border-border bg-black/35 px-3 py-2 backdrop-blur">
                <div><p className="py-eyebrow">{p.code}</p><p className="text-sm font-semibold leading-tight">{p.name}</p></div>
                <HealthBadge health={p.health} />
                <span className="py-num text-sm text-muted-foreground">{p.progress.percent}%</span>
              </div>
            ) : null}
            {mode === "3d" && activeDept ? <DepartmentCard key={activeDept.id} dept={activeDept} side={cardSide} pinned={!!pinned} person={pinned ? person : null} onClose={() => { setPinned(null); setPerson(null); }} onPointerEnter={card.enterCard} onPointerLeave={card.leaveCard} /> : null}
            <div className="absolute top-3 right-3 z-20 flex gap-1.5">
              {allowed3D ? (
                <button type="button" onClick={() => setPrefer(mode === "3d" ? "2d" : "3d")} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-black/30 px-2.5 text-xs backdrop-blur hover:bg-black/50">
                  {mode === "3d" ? <><LayoutList className="size-3.5" /> 2D view</> : <><Box className="size-3.5" /> 3D view</>}
                </button>
              ) : null}
              {mode === "3d" ? (
                <button type="button" onClick={() => { setFocus(null); setSelected(null); setPinned(null); setResetKey((k) => k + 1); }} className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-black/30 backdrop-blur hover:bg-black/50" aria-label="Reset camera"><RotateCcw className="size-3.5" /></button>
              ) : null}
              <button
                type="button"
                onClick={() => void (fullscreen ? fs.exit() : fs.enter())}
                className={cn("inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs backdrop-blur", fullscreen ? "border-primary/60 bg-primary/25 hover:bg-primary/35" : "border-border bg-black/30 hover:bg-black/50")}
                aria-label={fullscreen ? "Exit full screen" : "Full screen"}
              >
                {fullscreen ? <><Minimize className="size-3.5" /> Exit full screen <kbd className="rounded bg-black/30 px-1 text-[10px]">Esc</kbd></> : <><Expand className="size-3.5" /> Full screen</>}
              </button>
            </div>
            <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
              {(["COMPLETED", "ACTIVE", "BLOCKED", "PENDING"] as const).map((s) => <span key={s} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: STAGE_COLOR[s] }} />{{ COMPLETED: "Completed", ACTIVE: "In progress", BLOCKED: "Blocked", PENDING: "Not started" }[s]}</span>)}
              {mode === "3d" ? <span className="hidden sm:inline">· Move the cursor toward a department to see its progress and team · click to keep it open · drag to rotate, scroll to zoom</span> : null}
            </div>
          </div>
          {!allowed3D ? <p className="mt-2 text-xs text-muted-foreground">{!data.can.view3d ? "The 3D view isn't part of your access; this is the 2D view." : "This device can't show the 3D view; this is the 2D view."}</p> : null}
          {data.unstaged.total ? (
            <button type="button" onClick={() => setUnstagedOpen(true)} className="mt-3 flex w-full items-center gap-3 rounded-xl border border-dashed border-border px-4 py-2.5 text-left text-sm hover:bg-foreground/[0.03]">
              <span className="flex-1"><span className="font-medium">{data.unstaged.total} task(s) without a stage</span><span className="block text-xs text-muted-foreground">Counted in project progress. Open to see them.</span></span>
              <span className="w-24"><ProgressBar p={data.unstaged} /></span>
            </button>
          ) : null}
        </div>

        <div className="space-y-4" aria-label="Stage by stage">
          <p className="py-eyebrow px-1">Scroll through the lifecycle</p>
          {stages.map((s, i) => <Chapter key={s.key} stage={s} index={i} active={focus === null ? i === 0 : focus === i} onSelect={() => select(s.key)} register={register} />)}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <ImpactPanel projectId={id} />
        <MilestonesPanel milestones={data.milestones} />
      </div>
      {data.can.activity ? <ActivityFeed project={id} title="Project activity" /> : null}

      <StageDetail projectId={id} stage={selectedStage} onClose={() => setSelected(null)} />
      <StageDetail projectId={id} stage={null} unstaged={unstagedOpen} onClose={() => setUnstagedOpen(false)} />
      {settingsOpen ? <StageSettingsDialog projectId={id} config={data.stageConfig} open={settingsOpen} onOpenChange={setSettingsOpen} onSaved={() => mutate()} /> : null}
    </div>
  );
}
