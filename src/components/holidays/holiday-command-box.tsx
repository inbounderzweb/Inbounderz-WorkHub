"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ArrowUp, Check, Info, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COMMAND_EXAMPLES, parseHolidayCommand, type CommandError, type CommandPlan } from "@/lib/holiday-command";
import { weekdayName } from "@/lib/holidays";
import { api, ApiClientError, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { HolidayDTO } from "@/types/dto";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: string) => `${weekdayName(d).slice(0, 3)} ${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function subscribeMotion(cb: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
/** People who switch animations off get every answer at once. */
const useReducedMotion = () => useSyncExternalStore(subscribeMotion, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => false);

type Preview = {
  plan: CommandPlan;
  /** add: days that will be added or updated; remove/open: entries affected. */
  addDays: string[];
  sameDays: string[];
  updateDays: string[];
  affected: HolidayDTO[];
  warning: string | null;
};
type Step = { label: string; done: boolean };

/** Shows text a few characters at a time, like an assistant writing its answer. */
function Typewriter({ text, instant, onDone }: { text: string; instant: boolean; onDone?: () => void }) {
  const [n, setN] = useState(instant ? text.length : 0);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    if (instant) { done.current?.(); return; }
    let i = 0;
    const step = Math.max(1, Math.round(text.length / 60)); // ~1 second whatever the length
    const t = setInterval(() => {
      i = Math.min(text.length, i + step);
      setN(i);
      if (i >= text.length) { clearInterval(t); done.current?.(); }
    }, 16);
    return () => clearInterval(t);
  }, [text, instant]);
  return <>{text.slice(0, n)}{n < text.length ? <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-violet-500 align-middle" /> : null}</>;
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="space-y-1.5">
      {steps.map((s, i) => (
        <li key={i} className="flex animate-in items-center gap-2 text-sm fade-in slide-in-from-left-1 duration-300">
          {s.done ? <Check className="size-4 text-emerald-600" /> : <Loader2 className="size-4 animate-spin text-violet-500" />}
          <span className={s.done ? "text-muted-foreground" : "font-medium"}>{s.label}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Plain-English changes to the holiday calendar ("All Sundays leave", "2nd and 4th Saturday off", "Make 2 Oct a
 * working day"). Understood in the browser by built-in rules (lib/holiday-command.ts), no outside AI. It shows
 * its reasoning step by step and writes its answer out, then nothing is saved until the administrator confirms.
 */
export function HolidayCommandBox({ year, onApplied }: { year: number; onApplied: (year: number, days: string[]) => void }) {
  const reduced = useReducedMotion();
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const [error, setError] = useState<CommandError | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [answered, setAnswered] = useState(false);
  const [busy, setBusy] = useState<"" | "read" | "apply">("");
  const [progress, setProgress] = useState(0);
  const run = useRef(0);

  const pause = (ms: number) => (reduced ? Promise.resolve() : sleep(ms));
  const push = (label: string) => setSteps((s) => [...s.map((x) => ({ ...x, done: true })), { label, done: false }]);
  const finish = () => setSteps((s) => s.map((x) => ({ ...x, done: true })));

  function reset() {
    run.current++;
    setPreview(null); setError(null); setSteps([]); setAnswered(false); setBusy(""); setProgress(0);
  }

  async function read(command = text) {
    const id = ++run.current;
    const alive = () => run.current === id;
    setAsked(command); setPreview(null); setError(null); setAnswered(false); setSteps([]); setBusy("read");
    try {
      push("Reading your request…");
      await pause(450);
      const plan = parseHolidayCommand(command, year);
      if (!alive()) return;
      if (!plan.ok) { finish(); await pause(200); if (alive()) { setError(plan); setSteps([]); } return; }

      const what = plan.weekdayRule ? `${plan.dates.length} days by weekday rule` : plan.dates.length === 1 ? short(plan.dates[0]) : `${plan.dates.length} days from ${short(plan.dates[0])} to ${short(plan.dates[plan.dates.length - 1])}`;
      push(`Understood: ${plan.action === "add" ? `add "${plan.name}"` : plan.action === "remove" ? "remove" : "make a working day"} · ${what}`);
      await pause(500);
      if (!alive()) return;
      push(`Checking the ${plan.dates[0].slice(0, 4)} calendar for these days…`);
      const [existing] = await Promise.all([
        api<HolidayDTO[]>(`/api/holidays${qs({ from: plan.dates[0], to: plan.dates[plan.dates.length - 1] })}`),
        pause(550),
      ]);
      if (!alive()) return;

      const onDays = existing.filter((h) => plan.dates.includes(h.date));
      const p: Preview = { plan, addDays: [], sameDays: [], updateDays: [], affected: [], warning: null };
      if (plan.action === "add") {
        for (const d of plan.dates) {
          const same = onDays.find((h) => h.date === d && h.name.toLowerCase() === plan.name.toLowerCase());
          if (!same) p.addDays.push(d);
          else if (same.officeClosed !== plan.officeClosed || same.type !== plan.type) p.updateDays.push(d);
          else p.sameDays.push(d);
        }
        const others = onDays.filter((h) => h.name.toLowerCase() !== plan.name.toLowerCase());
        if (others.length) p.warning = `${others.length} of these days already have another holiday (${[...new Set(others.map((h) => h.name))].slice(0, 3).join(", ")}${others.length > 3 ? "…" : ""}). Both will be listed.`;
      } else if (plan.action === "remove") {
        if (plan.namedByUser) p.affected = onDays.filter((h) => h.name.toLowerCase().includes(plan.name.toLowerCase()));
        else if (plan.weekdayRule) {
          // "Remove all Sunday leave": the weekly-off entries, not a festival that happens to fall on a Sunday.
          p.affected = onDays.filter((h) => /\b(off|weekly|weekend)\b/i.test(h.name));
          if (!p.affected.length && onDays.length) { p.affected = onDays; p.warning = "No weekly-off entries on these days, so every holiday on them is listed. To remove just one, name it, e.g. \"remove Onam on 12 Sep\"."; }
        } else p.affected = onDays;
        if (!p.affected.length) p.warning = "Nothing on the calendar matches, so there's nothing to remove.";
      } else {
        p.affected = onDays.filter((h) => h.officeClosed);
        if (!p.affected.length) p.warning = onDays.length ? "These days are already working days (office open)." : "There's no holiday on these days; they're already working days.";
      }
      const count = plan.action === "add" ? p.addDays.length + p.updateDays.length : p.affected.length;
      push(count ? `Found ${count} day${count === 1 ? "" : "s"} to change${p.sameDays.length ? ` · ${p.sameDays.length} already done` : ""}` : "Nothing needs changing");
      await pause(400);
      if (!alive()) return;
      finish();
      await pause(150);
      if (alive()) setPreview(p);
    } catch (err) {
      if (alive()) { setSteps([]); toast.error(err instanceof ApiClientError ? err.message : "Couldn't check the calendar"); }
    } finally {
      if (alive()) setBusy("");
    }
  }

  const changes = preview ? (preview.plan.action === "add" ? preview.addDays.length + preview.updateDays.length : preview.affected.length) : 0;
  const days = preview ? (preview.plan.action === "add" ? [...preview.addDays, ...preview.updateDays] : preview.affected.map((h) => h.date)) : [];

  async function apply() {
    if (!preview || !changes) return;
    const { plan } = preview;
    const id = ++run.current;
    setBusy("apply");
    setSteps([]);
    setProgress(8);
    try {
      push(plan.action === "add" ? `Adding ${changes} day${changes === 1 ? "" : "s"} to the calendar…` : plan.action === "remove" ? `Removing ${changes} entr${changes === 1 ? "y" : "ies"}…` : `Opening the office on ${changes} day${changes === 1 ? "" : "s"}…`);
      const body = plan.action === "add"
        ? { command: asked, add: days.map((date) => ({ date, name: plan.name, type: plan.type, officeClosed: plan.officeClosed, note: "" })) }
        : plan.action === "remove" ? { command: asked, removeIds: preview.affected.map((h) => h.id) } : { command: asked, openIds: preview.affected.map((h) => h.id) };
      // The bar moves while the request runs, and finishes when it's done.
      const tick = setInterval(() => setProgress((p) => Math.min(88, p + 6)), 70);
      const [r] = await Promise.all([api<{ created: number; updated: number; removed: number; opened: number }>("/api/holidays/command", { method: "POST", body }), pause(700)]);
      clearInterval(tick);
      if (run.current !== id) return;
      setProgress(100);
      push("Updating the year view…");
      await pause(350);
      finish();
      toast.success(plan.action === "add" ? `Done: ${r.created} day(s) added${r.updated ? `, ${r.updated} updated` : ""}` : plan.action === "remove" ? `Done: ${r.removed} removed` : `Done: ${r.opened} made working days`);
      onApplied(Number(plan.dates[0].slice(0, 4)), days);
      await pause(500);
      if (run.current === id) { setText(""); reset(); }
    } catch (err) {
      setSteps([]); setBusy(""); setProgress(0);
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't apply it");
    }
  }

  const thinking = steps.length > 0 && !preview;

  return (
    <div className="relative overflow-hidden rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50/90 via-white to-sky-50/70 p-4 shadow-sm dark:border-violet-900 dark:from-violet-950/40 dark:via-background dark:to-sky-950/20">
      {busy ? <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 animate-pulse bg-gradient-to-r from-transparent via-violet-500 to-transparent" /> : null}
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <span className="flex size-6 items-center justify-center rounded-md bg-gradient-to-br from-violet-500 to-sky-500 text-white"><Sparkles className="size-3.5" /></span>
        Holiday assistant
        <span className="font-normal text-muted-foreground">· tell it what to change in plain words</span>
      </div>

      <form className="relative" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void read(); }}>
        <input
          value={text}
          onChange={(e) => { setText(e.target.value); if (!busy) { setPreview(null); setError(null); setSteps([]); } }}
          placeholder='e.g. "2nd and 4th Saturday off" or "Make 2 Oct a working day"'
          className="h-11 w-full rounded-lg border bg-card pr-12 pl-3.5 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-violet-400 focus-visible:ring-3 focus-visible:ring-violet-200 dark:focus-visible:ring-violet-900"
          aria-label="Holiday command"
          maxLength={300}
          disabled={busy === "apply"}
        />
        <Button type="submit" size="icon-sm" className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md bg-gradient-to-br from-violet-600 to-sky-600 text-white hover:opacity-90" disabled={!text.trim() || !!busy} aria-label="Ask">
          {busy === "read" ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      </form>

      {!steps.length && !preview && !error ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Try:</span>
          {COMMAND_EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => { setText(ex); void read(ex); }} className="rounded-full border bg-card px-2.5 py-0.5 transition hover:border-violet-400 hover:text-violet-700">{ex}</button>
          ))}
        </div>
      ) : null}

      {(thinking || busy === "apply") ? (
        <div className="mt-3 space-y-2.5 rounded-lg border bg-card/80 p-3">
          {asked && busy !== "apply" ? <p className="text-xs text-muted-foreground">You asked: <span className="text-foreground">&ldquo;{asked}&rdquo;</span></p> : null}
          <Steps steps={steps} />
          {busy === "apply" ? (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-sky-500 transition-[width] duration-200 ease-out" style={{ width: `${progress}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="mt-3 animate-in rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 fade-in duration-300 dark:bg-amber-950/30 dark:text-amber-200">
          <p className="font-medium"><Typewriter text={`Sorry, I didn't get that. ${error.message}`} instant={reduced} /></p>
          <p className="mt-1.5 text-xs">Things I understand: {error.examples.map((e) => `"${e}"`).join(" · ")}</p>
        </div>
      ) : null}

      {preview && busy !== "apply" ? (
        <div className="mt-3 animate-in space-y-3 rounded-lg border bg-card p-3 text-sm fade-in slide-in-from-bottom-1 duration-300">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-sky-500 text-white"><Sparkles className="size-3.5" /></span>
            <p className="flex-1 font-medium leading-relaxed"><Typewriter key={preview.plan.summary} text={preview.plan.summary} instant={reduced} onDone={() => setAnswered(true)} /></p>
            <Button variant="ghost" size="icon-sm" onClick={reset} aria-label="Close"><X /></Button>
          </div>

          {answered ? (
            <div className="space-y-3 pl-8">
              {preview.plan.action === "add" ? (
                <p className="text-xs text-muted-foreground"><span className="text-emerald-700">{preview.addDays.length} new</span>{preview.updateDays.length ? <>, <span className="text-sky-700">{preview.updateDays.length} updated</span></> : null}{preview.sameDays.length ? `, ${preview.sameDays.length} already on the calendar` : ""}.</p>
              ) : preview.affected.length ? (
                <p className="text-xs text-muted-foreground">{preview.plan.action === "remove" ? "Will be removed" : "Will become working days"}: {[...new Set(preview.affected.map((h) => h.name))].join(", ")}</p>
              ) : null}
              {days.length ? (
                <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                  {days.map((d, i) => (
                    <span key={`${d}-${i}`} style={reduced ? undefined : { animationDelay: `${Math.min(i, 40) * 18}ms` }}
                      className={cn("animate-in rounded px-1.5 py-0.5 text-[11px] tabular-nums fade-in zoom-in-95 fill-mode-both duration-300",
                        preview.plan.action === "remove" ? "bg-red-50 text-red-700 line-through" : preview.plan.officeClosed ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900")}>
                      {short(d)}
                    </span>
                  ))}
                </div>
              ) : null}
              {[...preview.plan.notes, ...(preview.warning ? [preview.warning] : [])].map((n) => <p key={n} className="flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 size-3.5 shrink-0" />{n}</p>)}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="mr-auto text-xs text-muted-foreground">{changes ? "Shall I go ahead?" : ""}</span>
                <Button variant="outline" size="sm" onClick={reset}>Cancel</Button>
                <Button size="sm" onClick={apply} disabled={!changes} className="bg-gradient-to-br from-violet-600 to-sky-600 text-white hover:opacity-90">
                  {preview.plan.action === "remove" ? `Yes, remove ${changes}` : preview.plan.action === "open" ? `Yes, make ${changes} working day${changes === 1 ? "" : "s"}` : `Yes, apply to ${changes} day${changes === 1 ? "" : "s"}`}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
