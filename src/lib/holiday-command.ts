import { type HolidayType, isWeekend } from "./holidays";

/**
 * Plain-English holiday commands, understood by rules in this file (no outside AI service, nothing leaves the app).
 * It reads the common ways people say these things:
 *
 *   all Sundays leave · every Saturday and Sunday off · weekends off in 2028
 *   2nd and 4th Saturday off · first & third Saturdays from April to December · last Friday of every month
 *   alternate Saturdays (= 2nd & 4th) · odd / even Saturdays
 *   25 Dec leave · 25 Dec to 31 Dec off as "Year-end break" · 14 Jan Pongal (optional)
 *   remove all Sunday leave · cancel 2nd Saturday off in May · make 2 Oct a working day
 *   ... except 26 Jan / except in December
 *
 * The result is a plan (what, which days, how) that the page shows before anything is saved. Anything it can't
 * read gives a clear message with examples, never a guess.
 */

export type CommandAction = "add" | "remove" | "open";

export type CommandPlan = {
  ok: true;
  action: CommandAction;
  /** Calendar days, yyyy-MM-dd, sorted. */
  dates: string[];
  name: string;
  /** The name was typed (true) or made up from the rule (false); removal matches typed names only. */
  namedByUser: boolean;
  type: HolidayType;
  officeClosed: boolean;
  /** A weekday rule (e.g. "all Sundays") rather than specific dates. */
  weekdayRule: boolean;
  summary: string;
  notes: string[];
};
export type CommandError = { ok: false; message: string; examples: string[] };

export const COMMAND_EXAMPLES = [
  "All Sundays leave",
  "2nd and 4th Saturday off",
  "Every Saturday off from April to June",
  "25 Dec to 31 Dec leave as Year-end break",
  "14 Jan Pongal as optional holiday",
  "Remove all Sunday leave",
  "Make 2 Oct a working day",
];

const MAX_DATES = 400;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAY_TITLE = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_TITLE = MONTHS.map((m) => m[0].toUpperCase() + m.slice(1));
const ORDINALS: Record<string, number> = { "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, "5th": 5, fifth: 5, last: -1 };
const ORD_LABEL: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", [-1]: "last" };

const MONTH_RX = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY_RX = "(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?";
const ORD_RX = "(?:1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last)";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const monthIndex = (word: string) => MONTHS.findIndex((m) => m.startsWith(word.slice(0, 3)));
const weekdayIndex = (word: string) => WEEKDAYS.findIndex((w) => w.startsWith(word.slice(0, 3)));
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dow = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const realDay = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);

function fail(message: string): CommandError {
  return { ok: false, message, examples: COMMAND_EXAMPLES };
}

/** Months a phrase limits itself to ("in March", "from April to June", "Jan and Feb"), 1-12; null = the whole year. */
function monthScope(text: string): { months: number[] | null; used: string[] } {
  const used: string[] = [];
  const range = new RegExp(`\\b(?:from|between)?\\s*${MONTH_RX}\\s*(?:to|till|until|through|-|–|and)\\s*${MONTH_RX}\\b`, "i").exec(text);
  // "from April to June" (a range) only when no day number is attached to the months (that's a date range).
  if (range && !/\d\s*$/.test(text.slice(0, range.index)) && !new RegExp(`^\\s*\\d`).test(text.slice(range.index + range[0].length))) {
    const a = monthIndex(range[1]) + 1;
    const b = monthIndex(range[2]) + 1;
    const isAnd = /\band\b/i.test(range[0]);
    used.push(range[0]);
    if (isAnd) return { months: [a, b], used };
    const out: number[] = [];
    for (let m = a; ; m = (m % 12) + 1) { out.push(m); if (m === b || out.length > 12) break; }
    return { months: out, used };
  }
  const single = [...text.matchAll(new RegExp(`\\b(?:in|of|during|for)\\s+(?:the\\s+month\\s+of\\s+)?${MONTH_RX}\\b`, "gi"))];
  if (single.length) {
    for (const s of single) used.push(s[0]);
    return { months: [...new Set(single.map((s) => monthIndex(s[1]) + 1))], used };
  }
  return { months: null, used };
}

/** Specific dates in a phrase: single days and ranges, in the given year unless a year is written. */
function specificDates(text: string, year: number): { dates: string[]; used: string[]; bad: string[] } {
  const dates = new Set<string>();
  const used: string[] = [];
  const bad: string[] = [];
  let rest = text;
  const take = (m: RegExpExecArray | RegExpMatchArray) => { used.push(m[0]); rest = rest.replace(m[0], " "); };
  const yr = (s?: string) => (s ? Number(s.length === 2 ? `20${s}` : s) : year);
  const addRange = (a: string, b: string, raw: string) => {
    if (a > b) [a, b] = [b, a];
    let n = 0;
    for (let d = new Date(`${a}T00:00:00Z`); d.toISOString().slice(0, 10) <= b && n < MAX_DATES; d.setUTCDate(d.getUTCDate() + 1), n++) dates.add(d.toISOString().slice(0, 10));
    if (n >= MAX_DATES) bad.push(`${raw} (too long)`);
  };
  const day = (y: number, m: number, d: number, raw: string) => { if (realDay(y, m, d)) return ymd(y, m, d); bad.push(raw); return null; };

  // ISO dates
  for (const m of [...rest.matchAll(/\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/g)]) { const d = day(+m[1], +m[2], +m[3], m[0]); if (d) dates.add(d); take(m); }
  // 25 dec 2027 to 2 jan 2028 / 25 dec - 31 dec
  for (const m of [...rest.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RX}\\s*(\\d{4})?\\s*(?:to|till|until|through|-|–)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RX}\\s*(\\d{4})?`, "gi"))]) {
    const a = day(yr(m[3]), monthIndex(m[2]) + 1, +m[1], m[0]);
    const b = day(yr(m[6] ?? m[3]), monthIndex(m[5]) + 1, +m[4], m[0]);
    if (a && b) addRange(a, b, m[0]);
    take(m);
  }
  // 25 - 31 dec / 25 to 31 december 2027
  for (const m of [...rest.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|till|until|-|–)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RX}\\s*(\\d{4})?`, "gi"))]) {
    const y = yr(m[4]); const mo = monthIndex(m[3]) + 1;
    const a = day(y, mo, +m[1], m[0]); const b = day(y, mo, +m[2], m[0]);
    if (a && b) addRange(a, b, m[0]);
    take(m);
  }
  // dec 25 - 31
  for (const m of [...rest.matchAll(new RegExp(`\\b${MONTH_RX}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|till|until|-|–)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b,?\\s*(\\d{4})?`, "gi"))]) {
    const y = yr(m[4]); const mo = monthIndex(m[1]) + 1;
    const a = day(y, mo, +m[2], m[0]); const b = day(y, mo, +m[3], m[0]);
    if (a && b) addRange(a, b, m[0]);
    take(m);
  }
  // 25 dec (2027) / 25th of december
  for (const m of [...rest.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RX}\\b,?\\s*(\\d{4})?`, "gi"))]) {
    const d = day(yr(m[3]), monthIndex(m[2]) + 1, +m[1], m[0]); if (d) dates.add(d); take(m);
  }
  // dec 25 (, 2027)
  for (const m of [...rest.matchAll(new RegExp(`\\b${MONTH_RX}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b,?\\s*(\\d{4})?`, "gi"))]) {
    const d = day(yr(m[3]), monthIndex(m[1]) + 1, +m[2], m[0]); if (d) dates.add(d); take(m);
  }
  // 25/12(/2027) — day first
  for (const m of [...rest.matchAll(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2}|\d{4}))?\b/g)]) {
    const d = day(yr(m[3]), +m[2], +m[1], m[0]); if (d) dates.add(d); take(m);
  }
  return { dates: [...dates].sort(), used, bad };
}

/** Weekday rules: "all Sundays", "2nd and 4th Saturday", "weekends", "alternate Saturdays", "last Friday". */
function weekdayRules(text: string): { rules: { weekday: number; which: number[] | null }[]; used: string[]; notes: string[] } {
  const rules: { weekday: number; which: number[] | null }[] = [];
  const used: string[] = [];
  const notes: string[] = [];
  if (/\bweekends?\b/i.test(text)) {
    rules.push({ weekday: 6, which: null }, { weekday: 0, which: null });
    used.push(/\bweekends?\b/i.exec(text)![0]);
  }
  const rx = new RegExp(`((?:${ORD_RX}\\s*(?:,|and|&|\\+|or)?\\s*)+|\\b(?:alternate|every\\s+other|odd|even)\\s+)?\\b${WEEKDAY_RX}\\b`, "gi");
  for (const m of text.matchAll(rx)) {
    const weekday = weekdayIndex(m[2]);
    if (weekday < 0) continue;
    const pre = (m[1] ?? "").toLowerCase();
    let which: number[] | null = null;
    if (/alternate|every\s+other/.test(pre)) { which = [2, 4]; notes.push(`"Alternate ${WEEKDAY_TITLE[weekday]}s" is read as the 2nd and 4th ${WEEKDAY_TITLE[weekday]} of each month.`); }
    else if (/\bodd\b/.test(pre)) which = [1, 3, 5];
    else if (/\beven\b/.test(pre)) which = [2, 4];
    else if (pre.trim()) which = [...new Set((pre.match(new RegExp(ORD_RX, "gi")) ?? []).map((o) => ORDINALS[o.toLowerCase()]))];
    // "Sunday and Saturday" both listed with one ordinal set ("2nd and 4th Saturday and Sunday") stay separate rules.
    rules.push({ weekday, which });
    used.push(m[0]);
  }
  return { rules, used, notes };
}

/** Days matching the rules in a year and month scope. */
function expand(rules: { weekday: number; which: number[] | null }[], year: number, months: number[] | null): string[] {
  const out = new Set<string>();
  for (const m of months ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    const n = daysIn(year, m);
    for (const r of rules) {
      const hits: string[] = [];
      for (let d = 1; d <= n; d++) if (dow(ymd(year, m, d)) === r.weekday) hits.push(ymd(year, m, d));
      if (!r.which) hits.forEach((h) => out.add(h));
      else for (const w of r.which) { const h = w === -1 ? hits[hits.length - 1] : hits[w - 1]; if (h) out.add(h); }
    }
  }
  return [...out].sort();
}

function ruleLabel(r: { weekday: number; which: number[] | null }) {
  const day = WEEKDAY_TITLE[r.weekday];
  if (!r.which) return `every ${day}`;
  const ords = r.which.map((w) => ORD_LABEL[w]);
  return `${ords.length > 1 ? `${ords.slice(0, -1).join(", ")} and ${ords[ords.length - 1]}` : ords[0]} ${day}`;
}

const STOP = new Set(["add", "mark", "make", "set", "put", "declare", "give", "keep", "create", "please", "all", "every", "each", "leave", "leaves", "holiday", "holidays", "off", "as", "for", "on", "in", "the", "a", "an", "office", "closed", "close", "is", "are", "be", "from", "to", "and", "of", "company", "weekly", "gazetted", "restricted", "optional", "public", "national", "year", "month", "months", "remove", "delete", "cancel", "undo", "clear", "working", "work", "open", "not", "no", "longer", "except", "excluding", "but", "named", "called", "it", "this", "that", "these", "those", "with", "till", "until", "through", "between", "rest", "also", "only", "both", "&", "+", "-", "–", ",", "or", "every", "other", "alternate", "odd", "even", "weekend", "weekends", "staff", "employees", "everyone", "our", "we", "will", "have", "has", "type", "information", "info", "listed"]);

/** A name typed with the command: in quotes, after "as/called/named", or the words left over (e.g. "14 Jan Pongal"). */
function nameFrom(text: string, used: string[]): string | null {
  const quoted = /["“']([^"”']{2,80})["”']/.exec(text);
  if (quoted) return quoted[1].trim();
  let rest = text;
  for (const u of used) rest = rest.replace(u, " ");
  const pick = (pool: string) => {
    const words = pool.replace(/\b20\d\d\b/g, " ").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'&-]/gu, "")).filter(Boolean);
    const kept = words.filter((w) => !STOP.has(w.toLowerCase()) && !/^\d+$/.test(w) && monthIndex(w.toLowerCase()) < 0 && weekdayIndex(w.toLowerCase()) < 0 && !(w.toLowerCase() in ORDINALS));
    // "Day" belongs in "Independence Day", but alone ("a working day") it isn't a name.
    while (kept.length && /^(day|days)$/i.test(kept[0])) kept.shift();
    return kept.length && !kept.every((w) => /^(day|days)$/i.test(w)) ? kept.join(" ").slice(0, 80) : null;
  };
  const after = /\b(?:as|called|named|for)\s+(.+)$/i.exec(rest);
  // "14 Jan Pongal as optional holiday": nothing usable after "as", so the words before it are the name.
  const name = (after ? pick(after[1]) : null) ?? pick(rest);
  if (!name || !/\p{L}/u.test(name)) return null;
  // Keep the user's own capitals; all lower-case gets Title Case.
  return /\p{Lu}/u.test(name) ? name : name.replace(/(^|\s)\p{Ll}/gu, (c) => c.toUpperCase());
}

/**
 * Reads one command. `year` is the year on screen, used when no year is written.
 */
export function parseHolidayCommand(input: string, year: number): CommandPlan | CommandError {
  const raw = input.trim().replace(/\s+/g, " ");
  if (raw.length < 3) return fail("Type what you'd like to change, for example \"All Sundays leave\".");
  if (raw.length > 300) return fail("Keep it to one short sentence.");
  const lower = raw.toLowerCase().replace(/[’`]/g, "'");

  // Exceptions: everything after "except / excluding / but not".
  const [main, exceptPart = ""] = lower.split(/\b(?:except|excluding|but\s+not|other\s+than)\b/);

  const yearMatch = /\b(20\d\d)\b/.exec(main);
  const theYear = yearMatch ? Number(yearMatch[1]) : year;

  const removing = /\b(remove|delete|cancel|undo|clear|drop|take\s+back|no\s+longer|not\s+(?:a\s+)?(?:holiday|leave|off))\b/.test(main);
  const working = /\b(working\s+days?|work\s+days?)\b/.test(main);
  const officeOpen = /\b(office\s+(?:is\s+|will\s+be\s+)?open|open\s+office|not\s+closed)\b/.test(main);

  const dated = specificDates(main, theYear);
  const scoped = monthScope(main.replace(new RegExp(dated.used.map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "$^", "g"), " "));
  const weekday = weekdayRules(main);

  if (dated.bad.length && !dated.dates.length) return fail(`"${dated.bad[0]}" isn't a real date.`);
  if (!dated.dates.length && !weekday.rules.length) {
    if (scoped.months) return fail("Which days? Add a weekday (e.g. \"every Saturday in May\") or dates (e.g. \"1 May to 3 May\").");
    return fail("I couldn't find any days in that. Mention a weekday (Sunday, 2nd Saturday…) or a date (25 Dec, 25 Dec to 31 Dec).");
  }

  let dates = weekday.rules.length ? expand(weekday.rules, theYear, scoped.months) : [];
  dates = [...new Set([...dates, ...dated.dates])].sort();

  // Exceptions: dates or months to leave out.
  const notes = [...weekday.notes];
  if (exceptPart.trim()) {
    const exDates = specificDates(exceptPart, theYear).dates;
    const exMonths = monthScope(/\b(?:in|of|during)\b/.test(exceptPart) ? exceptPart : `in ${exceptPart}`).months;
    const before = dates.length;
    dates = dates.filter((d) => !exDates.includes(d) && !(exMonths && !exDates.length && exMonths.includes(Number(d.slice(5, 7)))));
    if (before !== dates.length) notes.push(`${before - dates.length} day(s) left out as asked ("except${exceptPart}").`);
  }
  if (dated.bad.length) notes.push(`Skipped: ${dated.bad.join(", ")} (not a real date).`);
  if (!dates.length) return fail("That matches no days. Check the months or the exceptions.");
  if (dates.length > MAX_DATES) return fail(`That's ${dates.length} days; one command can change up to ${MAX_DATES}.`);

  // Type and office closed.
  const optional = /\b(restricted|optional|floating)\b/.test(main);
  const type: HolidayType = optional ? "RESTRICTED" : /\b(gazetted|public|national)\b/.test(main) ? "GAZETTED" : "OTHER";
  const typed = nameFrom(raw.split(/\b(?:except|excluding|but\s+not|other\s+than)\b/i)[0], [...dated.used, ...weekday.used, ...scoped.used]);
  // "Make 2 Oct a working day" / "office open on 2 Oct" → open that day. "Christmas Eve 24 Dec office open" → list it, office open.
  const action: CommandAction = removing ? "remove" : working || (officeOpen && !typed) ? "open" : "add";
  const infoOnly = officeOpen || /\b(for\s+info(?:rmation)?|just\s+list)\b/.test(main);
  const officeClosed = action === "open" ? false : !(optional || infoOnly);
  const fallback = weekday.rules.length && !dated.dates.length
    ? weekday.rules.length === 2 && weekday.rules.every((r) => !r.which) && weekday.rules.some((r) => r.weekday === 0) && weekday.rules.some((r) => r.weekday === 6)
      ? "Weekend off"
      : weekday.rules.length === 1 && !weekday.rules[0].which ? `Weekly off (${WEEKDAY_TITLE[weekday.rules[0].weekday]})` : `${weekday.rules.map(ruleLabel).join(" & ").replace(/^./, (c) => c.toUpperCase())} off`
    : dates.length > 1 ? "Company holiday" : "Company holiday";
  const name = typed ?? fallback;

  const scopeText = scoped.months ? ` in ${scoped.months.length > 2 ? `${MONTH_TITLE[scoped.months[0] - 1]} – ${MONTH_TITLE[scoped.months[scoped.months.length - 1] - 1]}` : scoped.months.map((m) => MONTH_TITLE[m - 1]).join(" and ")}` : "";
  const what = weekday.rules.length ? `${weekday.rules.map(ruleLabel).join(" and ")}${scopeText} ${theYear}` : dates.length === 1 ? dates[0] : `${dates.length} days (${dates[0]} to ${dates[dates.length - 1]})`;
  const weekendShare = dates.filter(isWeekend).length;
  const summary = action === "add"
    ? `Add "${name}" on ${what}: ${dates.length} day${dates.length === 1 ? "" : "s"}, ${officeClosed ? "office closed" : `office open (${type === "RESTRICTED" ? "optional holiday" : "listed for information"})`}.`
    : action === "remove"
      ? `Remove ${typed ? `"${name}"` : weekday.rules.length && !dated.dates.length ? "weekly-off days" : "holidays"} on ${what}.`
      : `Make ${what} a working day (office open).`;
  if (action === "add" && !weekday.rules.length && weekendShare === dates.length && dates.length > 0) notes.push("All of these days are already a Saturday or Sunday.");

  return { ok: true, action, dates, name, namedByUser: !!typed, type, officeClosed, weekdayRule: weekday.rules.length > 0 && !dated.dates.length, summary, notes };
}
