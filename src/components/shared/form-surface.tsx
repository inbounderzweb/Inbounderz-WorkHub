"use client";

/**
 * Where a big form is shown: as a popup (Dialog) or as a full page of its own.
 *
 * The create/edit forms (client, project, task, ticket, employee, department) are written once with these
 * components. Inside a <FormPage> they render as a page: a back arrow and title, the form in a card and the
 * Save/Cancel bar pinned to the bottom, so the person can leave for another module and come back. Anywhere
 * else they render as the familiar popup.
 *
 * On a page, what is typed is kept as a draft (useFormDraft), so leaving to check a new task loses nothing.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CloudCheck, History } from "lucide-react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCurrentUser } from "@/components/providers/user-provider";
import { cn } from "@/lib/utils";

type DraftState = { restoredAt: string | null; savedAt: string | null };
type PageContext = {
  /** Leave the page (the back arrow): goes back to where the person came from, keeping the draft. */
  onBack: () => void;
  /** Local-storage key of this page's draft; null when drafts are off. */
  draftKey: string | null;
  /** The record's updatedAt for edit pages: a draft made against an older version is not restored. */
  draftVersion: string | null;
  draft: DraftState;
  setDraft: (patch: Partial<DraftState>) => void;
  /** Puts the form back to how it was before the draft was restored (set by useFormDraft). */
  discard: (() => void) | null;
  setDiscard: (fn: (() => void) | null) => void;
  /** The form was saved or cancelled: delete the draft and stop writing it. */
  finish: () => void;
  isFinished: () => boolean;
};

const FormPageContext = createContext<PageContext | null>(null);
export const useFormPage = () => useContext(FormPageContext);

const DRAFT_PREFIX = "workhub.draft:";
const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 400;
/** Never written to the browser's storage. */
const SECRET = /password|secret|token/i;

/** Renders the form inside it as a full page. */
export function FormPage({ onBack, draftId, draftVersion, children }: { onBack: () => void; draftId?: string | null; draftVersion?: string | null; children: React.ReactNode }) {
  const me = useCurrentUser();
  const [draft, setDraftState] = useState<DraftState>({ restoredAt: null, savedAt: null });
  const [discard, setDiscardState] = useState<(() => void) | null>(null);
  const finished = useRef(false);
  // Per person, so someone else signing in on the same computer never sees it.
  const draftKey = draftId ? `${DRAFT_PREFIX}${me.id}:${draftId}` : null;
  const setDraft = useCallback((patch: Partial<DraftState>) => setDraftState((d) => ({ ...d, ...patch })), []);
  const setDiscard = useCallback((fn: (() => void) | null) => setDiscardState(() => fn), []);
  const finish = useCallback(() => {
    finished.current = true;
    if (draftKey) {
      try { localStorage.removeItem(draftKey); } catch { /* storage unavailable */ }
    }
  }, [draftKey]);
  const isFinished = useCallback(() => finished.current, []);
  const value = useMemo<PageContext>(
    () => ({ onBack, draftKey, draftVersion: draftVersion ?? null, draft, setDraft, discard, setDiscard, finish, isFinished }),
    [onBack, draftKey, draftVersion, draft, setDraft, discard, setDiscard, finish, isFinished]
  );
  return <FormPageContext.Provider value={value}>{children}</FormPageContext.Provider>;
}

const strip = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object" && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET.test(k)).map(([k, x]) => [k, strip(x)]));
  return v;
};

type Extra = { value: unknown; restore: (v: unknown) => void };

/**
 * Keeps what is typed into a form page in the browser, and puts it back when the person returns. Does nothing
 * in a popup. `extra` carries state the form keeps outside react-hook-form (e.g. a client's service requirements).
 */
export function useFormDraft<T extends FieldValues>(form: UseFormReturn<T>, extra?: Extra) {
  const ctx = useFormPage();
  const key = ctx?.draftKey ?? null;
  const version = ctx?.draftVersion ?? null;
  const setDraft = ctx?.setDraft;
  const setDiscard = ctx?.setDiscard;
  const isFinished = ctx?.isFinished;
  const extraRef = useRef<Extra | undefined>(extra);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ready = useRef(false);
  useEffect(() => { extraRef.current = extra; });

  // Restore once, on arrival; then save (a moment after the last change) while typing.
  useEffect(() => {
    if (!key) return;
    const write = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (!ready.current || isFinished?.()) return;
        try {
          const values = strip(form.getValues());
          const extraValue = extraRef.current?.value ?? null;
          // Nothing typed (or everything undone): no draft to keep.
          if (JSON.stringify(values) === JSON.stringify(strip(initial)) && extraValue === null) {
            localStorage.removeItem(key);
            setDraft?.({ savedAt: null });
            return;
          }
          const savedAt = new Date().toISOString();
          localStorage.setItem(key, JSON.stringify({ version, savedAt, values, extra: extraValue }));
          setDraft?.({ savedAt });
        } catch { /* storage full or unavailable: the form still works */ }
      }, SAVE_DELAY_MS);
    };
    // The form's own starting values (not what is on screen: in development this effect runs twice).
    const initial = { ...form.getValues(), ...(form.formState.defaultValues as T | undefined) } as T;
    try {
      const raw = localStorage.getItem(key);
      const saved = raw ? JSON.parse(raw) : null;
      const fresh = saved && Date.now() - new Date(saved.savedAt).getTime() < DRAFT_MAX_AGE_MS && (saved.version ?? null) === version;
      if (saved && !fresh) localStorage.removeItem(key);
      if (fresh) {
        form.reset({ ...initial, ...saved.values }, { keepDefaultValues: true });
        if (saved.extra !== null && saved.extra !== undefined) extraRef.current?.restore(saved.extra);
        setDraft?.({ restoredAt: saved.savedAt, savedAt: saved.savedAt });
        setDiscard?.(() => {
          localStorage.removeItem(key);
          form.reset(initial);
          extraRef.current?.restore(null);
          setDraft?.({ restoredAt: null, savedAt: null });
          setDiscard?.(null);
        });
      }
    } catch { /* a broken draft is ignored */ }
    ready.current = true;
    const sub = form.watch(write);
    const onExtra = () => write();
    window.addEventListener(EXTRA_EVENT, onExtra);
    return () => {
      sub.unsubscribe();
      window.removeEventListener(EXTRA_EVENT, onExtra);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [key, version, form, setDraft, setDiscard, isFinished]);

  // The extra state changed: save it too.
  const extraJson = extra ? JSON.stringify(extra.value ?? null) : "";
  useEffect(() => {
    if (key && extraJson) window.dispatchEvent(new Event(EXTRA_EVENT));
  }, [key, extraJson]);
}
const EXTRA_EVENT = "workhub:draft-extra";

/* ------------------------------ The surface components ------------------------------ */

type SurfaceProps = { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode };

export function FormSurface({ open, onOpenChange, children }: SurfaceProps) {
  const page = useFormPage();
  if (page) return open ? <>{children}</> : null;
  return <Dialog open={open} onOpenChange={onOpenChange}>{children}</Dialog>;
}

export function FormSurfaceContent({ className, children }: { className?: string; children: React.ReactNode }) {
  const page = useFormPage();
  if (!page) return <DialogContent className={className}>{children}</DialogContent>;
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-5xl space-y-5 pb-6 duration-300 animate-in fade-in-0 slide-in-from-bottom-1",
        // The form itself sits in a card, like every other section of the app.
        "[&>form]:rounded-lg [&>form]:bg-card [&>form]:p-5 [&>form]:shadow-card sm:[&>form]:p-6"
      )}
    >
      {children}
    </div>
  );
}

export function FormSurfaceHeader({ children }: { children: React.ReactNode }) {
  const page = useFormPage();
  if (!page) return <DialogHeader>{children}</DialogHeader>;
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <Button type="button" variant="ghost" size="icon" className="mt-0.5 shrink-0" aria-label="Back" onClick={page.onBack}><ArrowLeft className="size-5" /></Button>
        <div className="min-w-0 flex-1 space-y-1">{children}</div>
        <DraftStatus />
      </div>
      <DraftRestored />
    </div>
  );
}

export function FormSurfaceTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  const page = useFormPage();
  if (!page) return <DialogTitle className={className}>{children}</DialogTitle>;
  return <h1 className={cn("font-heading text-xl font-semibold sm:text-2xl", className)}>{children}</h1>;
}

export function FormSurfaceDescription({ className, children }: { className?: string; children: React.ReactNode }) {
  const page = useFormPage();
  if (!page) return <DialogDescription className={className}>{children}</DialogDescription>;
  return <p className={cn("text-sm text-muted-foreground", className)}>{children}</p>;
}

export function FormSurfaceFooter({ className, children }: { className?: string; children: React.ReactNode }) {
  const page = useFormPage();
  if (!page) return <DialogFooter className={className}>{children}</DialogFooter>;
  // Pinned: long forms never hide Save.
  return (
    // On phones the tab bar (h-16) is fixed at the bottom, so the bar sits just above it.
    <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center justify-end gap-2 rounded-lg border bg-card/95 p-3 shadow-card backdrop-blur lg:bottom-3 [&>button]:flex-1 sm:[&>button]:flex-none">
      {children}
    </div>
  );
}

/* ------------------------------ Draft notices ------------------------------ */

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function DraftStatus() {
  const page = useFormPage();
  if (!page?.draftKey || !page.draft.savedAt) return null;
  return (
    <span className="mt-2 hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex" title="You can leave this page and come back: what you typed is kept on this computer.">
      <CloudCheck className="size-4" /> Draft saved {time(page.draft.savedAt)}
    </span>
  );
}

function DraftRestored() {
  const page = useFormPage();
  if (!page?.draft.restoredAt) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-4 py-2.5 text-sm shadow-card">
      <History className="size-4 shrink-0 text-primary" />
      <span className="flex-1">Welcome back. We kept what you had typed (draft from {time(page.draft.restoredAt)}).</span>
      {page.discard ? <Button type="button" size="sm" variant="ghost" onClick={page.discard}>Discard draft</Button> : null}
    </div>
  );
}
