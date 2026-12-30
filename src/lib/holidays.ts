import { format, isValid, parse } from "date-fns";

/** Company holiday calendar: shared rules for the page, the upload preview and the server. */

export const HOLIDAY_TYPES = ["GAZETTED", "RESTRICTED", "OTHER"] as const;
export type HolidayType = (typeof HOLIDAY_TYPES)[number];
export const HOLIDAY_TYPE_LABELS: Record<HolidayType, string> = {
  GAZETTED: "Gazetted",
  RESTRICTED: "Restricted",
  OTHER: "Other",
};
export const HOLIDAY_TYPE_HINTS: Record<HolidayType, string> = {
  GAZETTED: "National / public holiday",
  RESTRICTED: "Optional holiday staff may choose",
  OTHER: "Festival or observance, for information",
};

export const MAX_HOLIDAY_IMPORT_ROWS = 500;
const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

/** One holiday as typed in or read from a sheet. `date` is a calendar day, yyyy-MM-dd. */
export type HolidayRow = { date: string; name: string; type: HolidayType; officeClosed: boolean; note: string };

/** "2027-10-02" → Saturday etc. Calendar days are read as UTC so the weekday never shifts with the time zone. */
export const dayOfWeek = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const isWeekend = (day: string) => [0, 6].includes(dayOfWeek(day));
export const weekdayName = (day: string) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][dayOfWeek(day)];

/** Columns we look for in the header row, in the order of the template. Matching ignores case and extra words. */
export const HOLIDAY_COLUMNS = [
  { key: "date", title: "Date", required: true, example: "2 Oct 2027", rx: /^(date|holiday date|day ?date)$/i },
  { key: "day", title: "Day", required: false, example: "Saturday", rx: /^(day|weekday)$/i },
  { key: "name", title: "Holiday or festival", required: true, example: "Gandhi Jayanti", rx: /(holiday|festival|occasion|name|event)/i },
  { key: "type", title: "Type", required: false, example: "Gazetted", rx: /^(type|category|kind)$/i },
  { key: "closed", title: "Office closed?", required: false, example: "Yes", rx: /(closed|off|leave|holiday\?)/i },
  { key: "note", title: "Note", required: false, example: "", rx: /(note|remark|comment|description)/i },
] as const;
type ColumnKey = (typeof HOLIDAY_COLUMNS)[number]["key"];

const DATE_FORMATS = ["d MMM yyyy", "d MMMM yyyy", "dd MMM yyyy", "d-MMM-yyyy", "d-MMM-yy", "dd-MM-yyyy", "dd/MM/yyyy", "d/M/yyyy", "MMM d, yyyy", "MMMM d, yyyy", "EEEE, d MMMM yyyy", "EEE, d MMM yyyy"];

/**
 * A sheet cell → yyyy-MM-dd, or null. Accepts real date cells, Excel day numbers and the common written forms
 * (4 Sep 2027, 04/09/2027 as day/month/year, 2027-09-04). Day/month order is Indian (day first).
 */
export function toDay(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // Spreadsheet dates are calendar days at midnight UTC.
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "number" && value > 20000 && value < 80000) {
    // Excel serial day (1900 date system).
    return new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86_400_000).toISOString().slice(0, 10);
  }
  const text = String(value).trim().replace(/\s+/g, " ").replace(/(\d)(st|nd|rd|th)\b/i, "$1");
  if (DAY_RX.test(text)) return isRealDay(text) ? text : null;
  for (const f of DATE_FORMATS) {
    const d = parse(text, f, new Date(2000, 0, 1));
    if (isValid(d) && d.getFullYear() >= 1900 && d.getFullYear() <= 2200) return format(d, "yyyy-MM-dd");
  }
  return null;
}

function isRealDay(day: string): boolean {
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

export function toHolidayType(value: unknown): HolidayType {
  const v = String(value ?? "").trim().toLowerCase();
  if (/gaz|public|national|mandatory|compulsory/.test(v)) return "GAZETTED";
  if (/restrict|optional|floating/.test(v)) return "RESTRICTED";
  return "OTHER";
}

/** Yes / Y / True / 1 / Closed / ✓ → true; anything else (No, blank) → false. */
export function toYes(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  return /^(y|yes|true|1|closed|holiday|off|✓|✔|x)$/i.test(String(value ?? "").trim());
}

export type ParsedSheet = {
  rows: (HolidayRow & { line: number })[];
  errors: { line: number; message: string }[];
  /** Header problems that stop the import, e.g. no Date column. */
  problem: string | null;
  /** Which columns were found, for the preview. */
  found: ColumnKey[];
};

const cellText = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());

/**
 * Reads holiday rows from a sheet (rows of cells). Finds the header row anywhere in the first 30 rows (titles and
 * notes above it are ignored), then reads every row below it. Empty rows are skipped; a row without a usable date
 * or name is reported with its line number and left out. The same date and name twice keeps the first.
 */
export function parseHolidaySheet(sheet: unknown[][]): ParsedSheet {
  const out: ParsedSheet = { rows: [], errors: [], problem: null, found: [] };
  let header = -1;
  let cols: Partial<Record<ColumnKey, number>> = {};
  for (let i = 0; i < Math.min(sheet.length, 30); i++) {
    const cells = (sheet[i] ?? []).map(cellText);
    const map: Partial<Record<ColumnKey, number>> = {};
    cells.forEach((c, idx) => {
      if (!c) return;
      for (const col of HOLIDAY_COLUMNS) {
        if (map[col.key] === undefined && col.rx.test(c)) {
          // "Holiday or festival" must not be taken as the closed column, nor the date column as the name.
          if (col.key === "closed" && /festival|name/i.test(c)) continue;
          if (col.key === "name" && map.date === idx) continue;
          map[col.key] = idx;
          break;
        }
      }
    });
    if (map.date !== undefined && map.name !== undefined) {
      header = i;
      cols = map;
      break;
    }
  }
  if (header < 0) {
    out.problem = "Couldn't find the header row. The sheet needs a row with at least a \"Date\" column and a \"Holiday or festival\" column.";
    return out;
  }
  out.found = HOLIDAY_COLUMNS.map((c) => c.key).filter((k) => cols[k] !== undefined);
  const seen = new Set<string>();
  for (let i = header + 1; i < sheet.length; i++) {
    const row = sheet[i] ?? [];
    const get = (k: ColumnKey) => (cols[k] === undefined ? null : row[cols[k]!]);
    if (row.every((c) => cellText(c) === "")) continue;
    const line = i + 1;
    const date = toDay(get("date"));
    const name = cellText(get("name")).replace(/\s+/g, " ");
    if (!date && !name) continue;
    if (!date) { out.errors.push({ line, message: `Row ${line}: "${cellText(get("date")) || "(empty)"}" isn't a date. Use a date like 2 Oct 2027.` }); continue; }
    if (!name) { out.errors.push({ line, message: `Row ${line}: the holiday name is empty.` }); continue; }
    if (name.length > 120) { out.errors.push({ line, message: `Row ${line}: the name is longer than 120 characters.` }); continue; }
    const key = `${date}|${name.toLowerCase()}`;
    if (seen.has(key)) { out.errors.push({ line, message: `Row ${line}: ${name} on ${date} is listed twice; the first is kept.` }); continue; }
    seen.add(key);
    out.rows.push({ line, date, name, type: toHolidayType(get("type")), officeClosed: toYes(get("closed")), note: cellText(get("note")).slice(0, 300) });
    if (out.rows.length >= MAX_HOLIDAY_IMPORT_ROWS) {
      out.errors.push({ line, message: `Only the first ${MAX_HOLIDAY_IMPORT_ROWS} holidays are read from one file.` });
      break;
    }
  }
  return out;
}

/** Minimal CSV reader (quoted fields, commas and new lines inside quotes, "" for a quote). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** The downloadable template: the same columns as the reference sheet, with two example rows. */
export function holidayTemplateCsv(year: number): string {
  const rows = [
    HOLIDAY_COLUMNS.map((c) => c.title),
    [`26 Jan ${year}`, weekdayName(`${year}-01-26`), "Republic Day", "Gazetted", "Yes", ""],
    [`2 Oct ${year}`, weekdayName(`${year}-10-02`), "Gandhi Jayanti", "Gazetted", "Yes", ""],
    [`14 Jan ${year}`, weekdayName(`${year}-01-14`), "Makar Sankranti / Pongal", "Restricted", "No", "Optional holiday"],
  ];
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n") + "\r\n";
}

/** Counts for the summary line, like the reference sheet: office-closed days, and how many fall on a weekend. */
export function holidaySummary(list: { date: string; officeClosed: boolean }[]) {
  const closed = list.filter((h) => h.officeClosed);
  return { total: list.length, closed: closed.length, closedOnWeekend: closed.filter((h) => isWeekend(h.date)).length };
}
