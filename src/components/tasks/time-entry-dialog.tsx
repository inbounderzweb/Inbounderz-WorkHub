"use client";

import { useState } from "react";
import { addDays, differenceInCalendarDays, format, parse, set } from "date-fns";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormRow } from "@/components/shared/form-row";
import { api, ApiClientError } from "@/lib/http";
import { clockDuration, parseDuration, parseTime } from "@/lib/time-input";
import type { TaskTimeLogDTO } from "@/types/dto";

const QUICK = [
  { label: "+15 m", seconds: 15 * 60 },
  { label: "+30 m", seconds: 30 * 60 },
  { label: "+1 h", seconds: 60 * 60 },
];

/** A text box that applies what was typed on Enter or when you leave it, and snaps back if it can't be read. */
function TypedField({ id, shown, apply, className }: { id: string; shown: string; apply: (text: string) => boolean; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== shown && !apply(draft)) toast.error(`Couldn't read “${draft}”`);
    setDraft(null);
  };
  return (
    <Input
      id={id}
      className={className}
      value={draft ?? shown}
      inputMode="text"
      autoComplete="off"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
    />
  );
}

/** Adds a session by hand (`entry` null) or corrects a finished one. Mount it only while open. */
export function TimeEntryDialog({ url, entry, onClose, onSaved }: { url: string; entry: TaskTimeLogDTO | null; onClose: () => void; onSaved: () => void }) {
  // Exact moments, so a field you don't touch keeps its seconds. A new entry starts as "the last hour".
  const [{ start, end }, setRange] = useState(() => {
    const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    return entry ? { start: new Date(entry.startedAt), end: new Date(entry.endedAt) } : { start: new Date(now.getTime() - 3_600_000), end: now };
  });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const seconds = Math.round((end.getTime() - start.getTime()) / 1000);
  const extraDays = differenceInCalendarDays(end, start);
  const problem = seconds <= 0 ? "The end must be after the start." : seconds > 86_400 ? "One entry can't be longer than 24 hours." : null;

  const at = (day: Date, t: { hours: number; minutes: number }) => set(day, { hours: t.hours, minutes: t.minutes, seconds: 0, milliseconds: 0 });
  // An end earlier on the clock than the start means the work ran past midnight.
  const after = (from: Date, to: Date) => (to < from ? addDays(to, 1) : to);

  function setStart(text: string) {
    const t = parseTime(text, start.getHours() >= 12);
    if (!t) return false;
    const next = at(start, t);
    setRange({ start: next, end: after(next, at(next, { hours: end.getHours(), minutes: end.getMinutes() })) });
    return true;
  }
  function setEnd(text: string) {
    const t = parseTime(text, end.getHours() >= 12);
    if (!t) return false;
    setRange({ start, end: after(start, at(start, t)) });
    return true;
  }
  function setDuration(text: string) {
    const s = parseDuration(text);
    if (s === null) return false;
    setRange({ start, end: new Date(start.getTime() + s * 1000) });
    return true;
  }
  function setDay(value: string) {
    if (!value) return;
    const shift = differenceInCalendarDays(parse(value, "yyyy-MM-dd", new Date()), start);
    setRange({ start: addDays(start, shift), end: addDays(end, shift) });
  }

  async function save() {
    setBusy(true);
    try {
      await api(url, { method: "PATCH", body: { entryId: entry?.id, startedAt: start.toISOString(), endedAt: end.toISOString(), reason: note.trim() } });
      toast.success(entry ? "Time updated" : "Time added");
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't save the time");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{entry ? "Edit time" : "Add time"}</DialogTitle>
          <DialogDescription>Type a time like 930 or 5:45pm, or just type how long you worked.</DialogDescription>
        </DialogHeader>
        <form id="time-entry" className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!problem) void save(); }}>
          <FormRow label="How long" htmlFor="te-duration">
            <TypedField id="te-duration" className="h-12 text-center font-mono text-2xl tabular-nums md:text-2xl" shown={clockDuration(seconds)} apply={setDuration} />
          </FormRow>
          <div className="flex flex-wrap justify-center gap-2">
            {QUICK.map((q) => (
              <Button key={q.label} type="button" variant="outline" size="sm" onClick={() => setRange({ start, end: new Date(end.getTime() + q.seconds * 1000) })}>{q.label}</Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <FormRow label="Start" htmlFor="te-start">
              <TypedField id="te-start" shown={format(start, "h:mm a")} apply={setStart} />
            </FormRow>
            <FormRow label={extraDays > 0 ? `End (+${extraDays} day)` : "End"} htmlFor="te-end">
              <TypedField id="te-end" shown={format(end, "h:mm a")} apply={setEnd} />
            </FormRow>
          </div>
          <FormRow label="Date" htmlFor="te-date">
            <Input id="te-date" type="date" value={format(start, "yyyy-MM-dd")} max={format(new Date(), "yyyy-MM-dd")} onChange={(e) => setDay(e.target.value)} />
          </FormRow>
          <FormRow label="Note (optional)" htmlFor="te-note">
            <Input id="te-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. forgot to start the timer" />
          </FormRow>
          {problem ? <p className="text-sm text-red-600" role="alert">{problem}</p> : null}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" form="time-entry" disabled={busy || !!problem}>{busy ? <Spinner /> : null} Save time</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
