/** Forgiving parsing for typed times and durations, so nobody has to scroll a time picker. */

/**
 * "9", "930", "09:30", "9.30pm", "21:15" → hours and minutes. Without am/pm, 1–12 keeps the half of the
 * day given by `fallbackPm` (the field's current value). Returns null when it isn't a time.
 */
export function parseTime(text: string, fallbackPm: boolean): { hours: number; minutes: number } | null {
  const m = text.trim().toLowerCase().replace(/\s+/g, "").match(/^(\d{1,2})[:.]?(\d{2})?(a|am|p|pm)?$/);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  if (minutes > 59 || hours > 23) return null;
  if (m[3]) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (m[3].startsWith("p") ? 12 : 0);
  } else if (hours >= 1 && hours <= 12 && !m[1].startsWith("0")) {
    hours = (hours % 12) + (fallbackPm ? 12 : 0);
  }
  return { hours, minutes };
}

/** "1:30", "1:30:15", "1h 30m", "45m", "1.5" (hours) or "90" (minutes) → seconds. Null when it isn't a duration. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  let m = t.match(/^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  m = t.match(/^(?:(\d+(?:\.\d+)?)h)?(?:(\d+)m(?:in)?)?$/);
  if (m && (m[1] || m[2])) return Math.round(Number(m[1] ?? 0) * 3600) + Number(m[2] ?? 0) * 60;
  if (/^\d*\.\d+$/.test(t)) return Math.round(Number(t) * 3600);
  if (/^\d+$/.test(t)) return Number(t) * 60;
  return null;
}

/** Seconds as "1:30:00". */
export function clockDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
