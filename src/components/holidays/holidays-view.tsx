"use client";

import { useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { AlertTriangle, CalendarHeart, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormRow } from "@/components/shared/form-row";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { TableSkeleton } from "@/components/shared/skeletons";
import { useCan } from "@/components/providers/user-provider";
import {
  HOLIDAY_COLUMNS,
  HOLIDAY_TYPE_HINTS,
  HOLIDAY_TYPE_LABELS,
  HOLIDAY_TYPES,
  holidaySummary,
  holidayTemplateCsv,
  isWeekend,
  parseCsv,
  parseHolidaySheet,
  weekdayName,
  type HolidayRow,
  type HolidayType,
  type ParsedSheet,
} from "@/lib/holidays";
import { api, ApiClientError, fetcher, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { HolidayDTO } from "@/types/dto";
import { HolidayCommandBox } from "./holiday-command-box";

/** Hidden for now. Set to true to show the Holiday assistant again. */
const SHOW_HOLIDAY_ASSISTANT = false;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
const longDay = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${d.slice(0, 4)}`;

const TYPE_TONE: Record<HolidayType, string> = {
  GAZETTED: "bg-red-50 text-red-700 ring-red-200",
  RESTRICTED: "bg-amber-50 text-amber-800 ring-amber-200",
  OTHER: "bg-slate-50 text-slate-600 ring-slate-200",
};

function TypeBadge({ type }: { type: HolidayType }) {
  return <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", TYPE_TONE[type])} title={HOLIDAY_TYPE_HINTS[type]}>{HOLIDAY_TYPE_LABELS[type]}</span>;
}

/** The company holiday calendar: everyone sees it; administrators upload the year's sheet and adjust days by hand. */
export function HolidaysView() {
  const canManage = useCan("settings:manage");
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [show, setShow] = useState<"all" | "closed" | HolidayType>("all");
  const [editing, setEditing] = useState<HolidayDTO | { date: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  // Days just changed by the assistant glow on the year view for a few seconds.
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function flashDays(days: string[]) {
    setFlash(new Set(days));
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(new Set()), 3500);
  }
  const { data, error, isLoading, mutate } = useSWR<HolidayDTO[]>(`/api/holidays${qs({ year })}`, fetcher, { keepPreviousData: true });

  const list = useMemo(() => (data ?? []).filter((h) => show === "all" || (show === "closed" ? h.officeClosed : h.type === show)), [data, show]);
  const summary = holidaySummary(data ?? []);
  const byDay = useMemo(() => {
    const m = new Map<string, HolidayDTO[]>();
    for (const h of data ?? []) m.set(h.date, [...(m.get(h.date) ?? []), h]);
    return m;
  }, [data]);

  async function toggleClosed(h: HolidayDTO, officeClosed: boolean) {
    await mutate((cur) => cur?.map((x) => (x.id === h.id ? { ...x, officeClosed } : x)), { revalidate: false });
    try {
      await api(`/api/holidays/${h.id}`, { method: "PATCH", body: { officeClosed } });
      toast.success(`${h.name}: ${officeClosed ? "office closed" : "office open"}`);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't change it");
    }
    await mutate();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Holiday calendar"
        description={canManage ? "The company's holidays for the year. Upload the year's sheet, then add, change or remove days here." : "The company's holidays for the year. Days marked office closed are holidays for everyone."}
        actions={canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => downloadTemplate(year)}><Download /> Template</Button>
            <Button variant="outline" onClick={() => setUploading(true)}><Upload /> Upload sheet</Button>
            <Button onClick={() => setEditing({ date: `${year}-01-01` })}><Plus /> Add holiday</Button>
          </div>
        ) : null}
      />

      {SHOW_HOLIDAY_ASSISTANT && canManage ? <HolidayCommandBox year={year} onApplied={(y, days) => { setYear(y); void mutate(); flashDays(days); }} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center rounded-lg border bg-card">
          <Button variant="ghost" size="icon" onClick={() => setYear((y) => y - 1)} aria-label="Previous year"><ChevronLeft /></Button>
          <span className="w-16 text-center text-sm font-semibold tabular-nums">{year}</span>
          <Button variant="ghost" size="icon" onClick={() => setYear((y) => y + 1)} aria-label="Next year"><ChevronRight /></Button>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>Days the office is closed <strong className="ml-1 text-red-600 tabular-nums">{summary.closed}</strong></span>
          <span>On a Saturday or Sunday <strong className="ml-1 text-red-600 tabular-nums">{summary.closedOnWeekend}</strong></span>
          <span className="text-muted-foreground">Listed <strong className="ml-1 text-foreground tabular-nums">{summary.total}</strong></span>
        </div>
        <Select value={show} onValueChange={(v) => setShow(v as typeof show)}>
          <SelectTrigger className="ml-auto w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All holidays</SelectItem>
            <SelectItem value="closed">Office closed only</SelectItem>
            {HOLIDAY_TYPES.map((t) => <SelectItem key={t} value={t}>{HOLIDAY_TYPE_LABELS[t]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {error ? <ErrorState onRetry={() => mutate()} /> : (
        <>
          <YearCalendar year={year} byDay={byDay} flash={flash} onPick={canManage ? (day) => { const h = byDay.get(day)?.[0]; setEditing(h ?? { date: day }); } : undefined} />

          <div className="overflow-hidden rounded-lg border bg-card">
            {isLoading && !data ? <TableSkeleton rows={8} cols={6} /> : !list.length ? (
              <EmptyState icon={CalendarHeart} title={data?.length ? "No holidays match" : `No holidays for ${year} yet`} description={canManage && !data?.length ? "Upload the year's sheet, or add days one by one." : undefined} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40">
                    <TableHead className="pl-4">Date</TableHead>
                    <TableHead>Day</TableHead>
                    <TableHead>Holiday or festival</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Office closed?</TableHead>
                    <TableHead>Note</TableHead>
                    {canManage ? <TableHead className="w-20 pr-4" /> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((h, i) => {
                    const newMonth = i === 0 || list[i - 1].date.slice(0, 7) !== h.date.slice(0, 7);
                    return [
                      newMonth ? (
                        <TableRow key={`m-${h.date.slice(0, 7)}`} className="hover:bg-transparent">
                          <TableCell colSpan={canManage ? 7 : 6} className="bg-muted/20 pl-4 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{MONTHS[Number(h.date.slice(5, 7)) - 1]}</TableCell>
                        </TableRow>
                      ) : null,
                      <TableRow key={h.id} className={cn(h.officeClosed && "bg-red-50/50")}>
                        <TableCell className="pl-4 whitespace-nowrap tabular-nums">{longDay(h.date)}</TableCell>
                        <TableCell className={cn("whitespace-nowrap", isWeekend(h.date) ? "text-muted-foreground" : "")}>{weekdayName(h.date)}</TableCell>
                        <TableCell className="font-medium">{h.name}</TableCell>
                        <TableCell><TypeBadge type={h.type} /></TableCell>
                        <TableCell>
                          {canManage ? (
                            <label className="inline-flex items-center gap-2 text-sm"><Switch checked={h.officeClosed} onCheckedChange={(v) => toggleClosed(h, v)} aria-label={`Office closed on ${h.name}`} />{h.officeClosed ? <span className="font-semibold">Yes</span> : "No"}</label>
                          ) : h.officeClosed ? <span className="font-semibold text-red-700">Yes</span> : <span className="text-muted-foreground">No</span>}
                        </TableCell>
                        <TableCell className="max-w-[240px] truncate text-sm text-muted-foreground" title={h.note}>{h.note}</TableCell>
                        {canManage ? (
                          <TableCell className="pr-4 text-right">
                            <Button variant="ghost" size="icon" onClick={() => setEditing(h)} aria-label={`Edit ${h.name}`}><Pencil /></Button>
                          </TableCell>
                        ) : null}
                      </TableRow>,
                    ];
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </>
      )}

      {editing ? <HolidayDialog value={editing} onClose={() => setEditing(null)} onSaved={() => mutate()} /> : null}
      {uploading ? <UploadDialog year={year} onClose={() => setUploading(false)} onImported={(y) => { if (y) setYear(y); void mutate(); }} /> : null}
    </div>
  );
}

function downloadTemplate(year: number) {
  const blob = new Blob(["\uFEFF" + holidayTemplateCsv(year)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `holiday-list-${year}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Twelve small months. Office-closed days are red; other holidays get a dot; weekends are greyed. */
function YearCalendar({ year, byDay, flash, onPick }: { year: number; byDay: Map<string, HolidayDTO[]>; flash: Set<string>; onPick?: (day: string) => void }) {
  return (
    <div className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b pb-3 text-xs sm:col-span-2 lg:col-span-3 xl:col-span-4">
        <span className="flex items-center gap-1.5"><span className="size-3.5 rounded bg-red-500" /><strong className="font-semibold">Holiday</strong><span className="text-muted-foreground">office closed</span></span>
        <span className="flex items-center gap-1.5"><span className="size-3.5 rounded bg-amber-100 ring-1 ring-amber-300" /><strong className="font-semibold">Working day</strong><span className="text-muted-foreground">listed (optional holiday or festival), office open</span></span>
        <span className="text-muted-foreground">Hover a day to see its name.{onPick ? " Click a day to add or change a holiday." : ""}</span>
      </div>
      {MONTHS.map((name, m) => {
        const first = new Date(Date.UTC(year, m, 1)).getUTCDay();
        const lead = (first + 6) % 7; // Monday first
        const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
        return (
          <div key={name}>
            <p className="mb-1.5 text-sm font-semibold">{name}</p>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[11px]">
              {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className="py-0.5 text-muted-foreground">{d}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
              {Array.from({ length: days }, (_, i) => {
                const day = `${year}-${pad(m + 1)}-${pad(i + 1)}`;
                const hs = byDay.get(day) ?? [];
                const closed = hs.some((h) => h.officeClosed);
                const title = hs.map((h) => `${h.name}${h.officeClosed ? " (office closed)" : ` (${HOLIDAY_TYPE_LABELS[h.type]})`}`).join("\n");
                const cls = cn(
                  "relative flex aspect-square items-center justify-center rounded tabular-nums",
                  isWeekend(day) && !hs.length && "text-muted-foreground/70",
                  closed && "bg-red-500 font-semibold text-white",
                  !closed && hs.length > 0 && "bg-amber-100 font-medium text-amber-900",
                  onPick && "cursor-pointer hover:ring-2 hover:ring-primary/40",
                  flash.has(day) && "z-10 animate-pulse ring-2 ring-violet-500 ring-offset-1 motion-reduce:animate-none",
                );
                return onPick ? (
                  <button key={day} type="button" className={cls} title={title || `Add a holiday on ${longDay(day)}`} onClick={() => onPick(day)}>{i + 1}</button>
                ) : (
                  <span key={day} className={cls} title={title || undefined}>{i + 1}</span>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function HolidayDialog({ value, onClose, onSaved }: { value: HolidayDTO | { date: string }; onClose: () => void; onSaved: () => void }) {
  const existing = "id" in value ? value : null;
  const [date, setDate] = useState(value.date);
  const [name, setName] = useState(existing?.name ?? "");
  const [type, setType] = useState<HolidayType>(existing?.type ?? "GAZETTED");
  const [officeClosed, setOfficeClosed] = useState(existing?.officeClosed ?? true);
  const [note, setNote] = useState(existing?.note ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<"" | "save" | "delete">("");

  async function save() {
    setPending("save");
    setErrors({});
    try {
      await api(existing ? `/api/holidays/${existing.id}` : "/api/holidays", { method: existing ? "PATCH" : "POST", body: { date, name, type, officeClosed, note } });
      toast.success(existing ? "Holiday updated" : `${name} added`);
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) { setErrors(err.fieldErrors ?? {}); toast.error(err.message); } else toast.error("Couldn't save");
    } finally {
      setPending("");
    }
  }

  async function remove() {
    if (!existing || !window.confirm(`Remove ${existing.name} from the calendar?`)) return;
    setPending("delete");
    try {
      await api(`/api/holidays/${existing.id}`, { method: "DELETE" });
      toast.success(`${existing.name} removed`);
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't remove it");
    } finally {
      setPending("");
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? "Edit holiday" : "Add a holiday"}</DialogTitle>
          <DialogDescription>{existing?.source === "UPLOAD" ? "From the uploaded sheet. Changes here are kept even if the sheet is uploaded again with other values for other days." : "Extra days, such as a company event or a local festival, can be added any time."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <FormRow label="Date" htmlFor="h-date" required error={errors.date}>
              <Input id="h-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </FormRow>
            <FormRow label="Day">
              <Input value={date ? weekdayName(date) : ""} disabled />
            </FormRow>
          </div>
          <FormRow label="Holiday or festival" htmlFor="h-name" required error={errors.name}>
            <Input id="h-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Onam" />
          </FormRow>
          <FormRow label="Type" htmlFor="h-type" description={HOLIDAY_TYPE_HINTS[type]}>
            <Select value={type} onValueChange={(v) => setType(v as HolidayType)}>
              <SelectTrigger id="h-type" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{HOLIDAY_TYPES.map((t) => <SelectItem key={t} value={t}>{HOLIDAY_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
          </FormRow>
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <span><span className="block text-sm font-medium">Office closed</span><span className="block text-xs text-muted-foreground">A holiday for everyone. Off: listed for information only.</span></span>
            <Switch checked={officeClosed} onCheckedChange={setOfficeClosed} />
          </label>
          <FormRow label="Note" htmlFor="h-note" error={errors.note}>
            <Input id="h-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. Kerala office only" />
          </FormRow>
        </div>
        <DialogFooter className="sm:justify-between">
          {existing ? <Button variant="ghost" className="text-destructive" onClick={remove} disabled={!!pending}>{pending === "delete" ? <Spinner /> : <Trash2 />} Remove</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={!!pending}>Cancel</Button>
            <Button onClick={save} disabled={!!pending || !date || name.trim().length < 2}>{pending === "save" ? <Spinner /> : null} {existing ? "Save" : "Add holiday"}</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Preview = ParsedSheet & { file: string; existing: Map<string, HolidayDTO> };

/** Upload: read the sheet in the browser, show what will happen row by row, then import. */
function UploadDialog({ year, onClose, onImported }: { year: number; onClose: () => void; onImported: (year: number | null) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState(false);

  async function read(file: File) {
    setReading(true);
    setPreview(null);
    try {
      let sheet: unknown[][];
      if (/\.csv$/i.test(file.name)) sheet = parseCsv(await file.text());
      else if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import("read-excel-file/browser");
        sheet = await readSheet(file);
      } else {
        toast.error("Upload an Excel (.xlsx) or CSV file. Older .xls files: open in Excel and save as .xlsx first.");
        return;
      }
      const parsed = parseHolidaySheet(sheet);
      const days = parsed.rows.map((r) => r.date).sort();
      const existing = new Map<string, HolidayDTO>();
      if (days.length) {
        const current = await api<HolidayDTO[]>(`/api/holidays${qs({ from: days[0], to: days[days.length - 1] })}`);
        for (const h of current) existing.set(`${h.date}|${h.name.toLowerCase()}`, h);
      }
      setPreview({ ...parsed, file: file.name, existing });
    } catch (err) {
      console.error(err);
      toast.error("Couldn't read this file. Check it opens in Excel and has the columns shown above.");
    } finally {
      setReading(false);
    }
  }

  const status = (r: HolidayRow) => {
    const old = preview?.existing.get(`${r.date}|${r.name.toLowerCase()}`);
    if (!old) return "New";
    return old.type !== r.type || old.officeClosed !== r.officeClosed || old.note !== r.note || old.name !== r.name ? "Updates" : "Same";
  };
  const counts = preview ? preview.rows.reduce((a, r) => { a[status(r)]++; return a; }, { New: 0, Updates: 0, Same: 0 } as Record<string, number>) : null;

  async function submit() {
    if (!preview) return;
    setPending(true);
    try {
      const r = await api<{ created: number; updated: number; unchanged: number }>("/api/holidays/import", { method: "POST", body: { rows: preview.rows.map((r) => ({ date: r.date, name: r.name, type: r.type, officeClosed: r.officeClosed, note: r.note })) } });
      toast.success(`Holiday list uploaded: ${r.created} added, ${r.updated} updated${r.unchanged ? `, ${r.unchanged} already up to date` : ""}`);
      const years = [...new Set(preview.rows.map((x) => Number(x.date.slice(0, 4))))];
      onImported(years.length === 1 ? years[0] : null);
      onClose();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't upload the list");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="size-5 text-emerald-600" /> Upload the holiday list</DialogTitle>
          <DialogDescription>Read from an Excel (.xlsx) or CSV file. You see every row before anything is saved.</DialogDescription>
        </DialogHeader>

        <div className="space-y-2 rounded-lg border border-sky-200 bg-sky-50/60 p-4 text-sm dark:border-sky-900 dark:bg-sky-950/20">
          <p className="font-medium">What the sheet should look like</p>
          <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
            <li>One row per holiday, under a header row. Titles or notes above the header row are fine; they&apos;re skipped.</li>
            <li><strong className="text-foreground">Date</strong> and <strong className="text-foreground">Holiday or festival</strong> are required. Dates like <em>2 Oct 2027</em>, <em>02/10/2027</em> (day first) or Excel date cells all work.</li>
            <li><strong className="text-foreground">Type</strong>: Gazetted, Restricted or Other (empty = Other). <strong className="text-foreground">Office closed?</strong>: Yes or No (empty = No). <strong className="text-foreground">Day</strong> is ignored (worked out from the date) and <strong className="text-foreground">Note</strong> is optional.</li>
            <li>Uploading again updates the same date + name and adds new ones. Days added by hand are never removed.</li>
          </ul>
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-xs">
              <thead className="bg-foreground text-background"><tr>{HOLIDAY_COLUMNS.map((c) => <th key={c.key} className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">{c.title}{c.required ? " *" : ""}</th>)}</tr></thead>
              <tbody>
                <tr className="border-t"><td className="px-2 py-1">2 Oct {year}</td><td className="px-2 py-1">{weekdayName(`${year}-10-02`)}</td><td className="px-2 py-1">Gandhi Jayanti</td><td className="px-2 py-1">Gazetted</td><td className="px-2 py-1 font-semibold">Yes</td><td className="px-2 py-1" /></tr>
                <tr className="border-t"><td className="px-2 py-1">28 Oct {year}</td><td className="px-2 py-1">{weekdayName(`${year}-10-28`)}</td><td className="px-2 py-1">Naraka Chaturdashi</td><td className="px-2 py-1">Restricted</td><td className="px-2 py-1">No</td><td className="px-2 py-1">Diwali in parts of South India</td></tr>
              </tbody>
            </table>
          </div>
          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => downloadTemplate(year)}><Download className="size-3.5" /> Download a template with these columns</Button>
        </div>

        <label className={cn("flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-6 text-center text-sm transition hover:border-primary/60 hover:bg-muted/40", reading && "pointer-events-none opacity-60")}>
          {reading ? <Spinner /> : <Upload className="size-5 text-muted-foreground" />}
          <span className="font-medium">{preview ? `${preview.file} · choose another file` : "Choose the Excel or CSV file"}</span>
          <span className="text-xs text-muted-foreground">.xlsx or .csv · the first sheet is read</span>
          <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
        </label>

        {preview ? (
          preview.problem ? (
            <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> {preview.problem}</p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm">
                <strong>{preview.rows.length}</strong> holiday{preview.rows.length === 1 ? "" : "s"} found: <span className="text-emerald-700">{counts!.New} new</span>, <span className="text-sky-700">{counts!.Updates} will update</span>, <span className="text-muted-foreground">{counts!.Same} already the same</span>
                {preview.errors.length ? <>, <span className="text-destructive">{preview.errors.length} row{preview.errors.length === 1 ? "" : "s"} skipped</span></> : null}.
                {!preview.found.includes("closed") ? <span className="block text-xs text-amber-700">No &quot;Office closed?&quot; column: every day is read as office open. Turn days on in the list after uploading.</span> : null}
              </p>
              {preview.errors.length ? (
                <ul className="max-h-28 list-disc space-y-0.5 overflow-y-auto rounded-md border border-destructive/30 bg-destructive/5 py-2 pr-2 pl-6 text-xs text-destructive">
                  {preview.errors.map((e, i) => <li key={i}>{e.message}</li>)}
                </ul>
              ) : null}
              {preview.rows.length ? (
                <div className="max-h-72 overflow-y-auto rounded-md border">
                  <Table>
                    <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40"><TableHead className="pl-3">Date</TableHead><TableHead>Day</TableHead><TableHead>Holiday</TableHead><TableHead>Type</TableHead><TableHead>Closed?</TableHead><TableHead className="pr-3">Result</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {preview.rows.map((r) => {
                        const st = status(r);
                        return (
                          <TableRow key={`${r.line}`}>
                            <TableCell className="pl-3 whitespace-nowrap tabular-nums">{longDay(r.date)}</TableCell>
                            <TableCell className="whitespace-nowrap">{weekdayName(r.date)}</TableCell>
                            <TableCell>{r.name}{r.note ? <span className="block text-xs text-muted-foreground">{r.note}</span> : null}</TableCell>
                            <TableCell><TypeBadge type={r.type} /></TableCell>
                            <TableCell>{r.officeClosed ? <strong>Yes</strong> : "No"}</TableCell>
                            <TableCell className={cn("pr-3 text-xs font-medium", st === "New" ? "text-emerald-700" : st === "Updates" ? "text-sky-700" : "text-muted-foreground")}>{st === "Updates" ? "Will update" : st}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              ) : null}
            </div>
          )
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !preview || !!preview.problem || !preview.rows.length || counts!.New + counts!.Updates === 0}>
            {pending ? <Spinner /> : null} {preview && counts ? `Import ${counts.New + counts.Updates} holiday${counts.New + counts.Updates === 1 ? "" : "s"}` : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
