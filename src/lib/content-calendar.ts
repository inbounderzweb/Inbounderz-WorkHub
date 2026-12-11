/** Shared (browser + server) rules for the project content calendar: social posts with reminders. */

export const CONTENT_PLATFORMS = ["INSTAGRAM", "FACEBOOK", "LINKEDIN", "X", "YOUTUBE", "OTHER"] as const;
export type ContentPlatform = (typeof CONTENT_PLATFORMS)[number];
export const PLATFORM_LABELS: Record<ContentPlatform, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", LINKEDIN: "LinkedIn", X: "X (Twitter)", YOUTUBE: "YouTube", OTHER: "Other" };

export const CONTENT_STATUSES = ["PLANNED", "READY", "POSTED", "CANCELLED"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];
export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = { PLANNED: "Planned", READY: "Ready to post", POSTED: "Posted", CANCELLED: "Cancelled" };
/** Still needs doing, so it can be reminded about or be missed. */
export const OPEN_CONTENT_STATUSES: ContentStatus[] = ["PLANNED", "READY"];

export const REMIND_OPTIONS = [
  { value: 0, label: "On the day only" },
  { value: 1, label: "1 day before, and on the day" },
  { value: 2, label: "2 days before, and on the day" },
  { value: 3, label: "3 days before, and on the day" },
  { value: 7, label: "1 week before, and on the day" },
];

/** Dates are plain calendar days ("yyyy-MM-dd"), so "the 24th" is the 24th in every time zone. */
export function isCalendarDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type ReminderKind = "UPCOMING" | "TODAY" | "OVERDUE";
export const reminderKind = (date: string, today: string): ReminderKind => (date < today ? "OVERDUE" : date === today ? "TODAY" : "UPCOMING");
