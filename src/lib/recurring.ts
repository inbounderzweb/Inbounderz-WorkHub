/**
 * Monthly recurring deliverables: pure scheduling rules shared by the server and the UI.
 * No database or server-only imports, so scripts/test-recurring-rules.ts can check them directly.
 *
 * A recurring service produces one Task per calendar month ("period", "yyyy-MM"). Month 1 is the
 * service's start month. Each instance is tracked on its own: finishing January never touches February.
 *
 * Finite services ("FIXED", N months) create all N instances up front, so the project's progress
 * reflects the full commitment. Unlimited services keep only a short window of instances ahead
 * (the current month and the next) and are topped up by an idempotent sweep until they end.
 */

export const RECURRING_FREQUENCIES = ["MONTHLY"] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

/** FIXED = a set number of months. UNLIMITED = until the service is cancelled or the project closes. */
export const RECURRING_DURATION_TYPES = ["FIXED", "UNLIMITED"] as const;
export type RecurringDurationType = (typeof RECURRING_DURATION_TYPES)[number];

/** Durations offered as one-click choices; any other number is a custom duration. */
export const RECURRING_DURATION_PRESETS = [1, 3, 4, 6, 12] as const;
/** Upper bound for a custom duration (5 years). */
export const MAX_RECURRING_MONTHS = 60;

/**
 * ACTIVE: generating and being worked. PAUSED: no new months; not-started months are put on hold.
 * CANCELLED: stopped early by a person. ENDED: finished its months, or its project closed.
 */
export const RECURRING_STATUSES = ["ACTIVE", "PAUSED", "CANCELLED", "ENDED"] as const;
export type RecurringStatus = (typeof RECURRING_STATUSES)[number];
export const RECURRING_STATUS_LABELS: Record<RecurringStatus, string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  CANCELLED: "Cancelled",
  ENDED: "Ended",
};

/**
 * How many months past the current one are created ahead. 0: a month's task appears only once that month has
 * started (on the 1st, business time), for fixed and unlimited services alike. So a finished month shows 100%
 * until the next month opens, and nobody sees next month's work early.
 */
export const RECURRING_LOOKAHEAD_MONTHS = 0;

/**
 * The time zone months turn over in. A new month's task opens at midnight here, not at midnight UTC (which is
 * 5:30 AM in India). Set NEXT_PUBLIC_APP_TIMEZONE to change it.
 */
export const BUSINESS_TIME_ZONE = process.env.NEXT_PUBLIC_APP_TIMEZONE || "Asia/Kolkata";

const PERIOD_RX = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isPeriod(value: unknown): value is string {
  return typeof value === "string" && PERIOD_RX.test(value);
}

/** "2027-03" → { year: 2027, month: 3 }. */
export function parsePeriod(period: string): { year: number; month: number } {
  const m = PERIOD_RX.exec(period);
  if (!m) throw new Error(`Invalid period "${period}"`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

export function toPeriod(year: number, month: number): string {
  // Normalise month overflow (month 13 → January next year, month 0 → December last year).
  const zero = year * 12 + (month - 1);
  const y = Math.floor(zero / 12);
  const mo = zero - y * 12 + 1;
  return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}`;
}

const monthFormat = new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit" });

/**
 * The calendar month of a moment, in business time (BUSINESS_TIME_ZONE). Dates the app stores as UTC days
 * (midnight UTC) fall on the same day there, so they keep their month.
 */
export function periodOf(date: Date): string {
  const parts = monthFormat.formatToParts(date);
  return toPeriod(Number(parts.find((p) => p.type === "year")!.value), Number(parts.find((p) => p.type === "month")!.value));
}

export function addMonths(period: string, months: number): string {
  const { year, month } = parsePeriod(period);
  return toPeriod(year, month + months);
}

/** Whole months from `a` to `b` (b − a). Same month = 0. */
export function monthsBetween(a: string, b: string): number {
  const pa = parsePeriod(a);
  const pb = parsePeriod(b);
  return (pb.year - pa.year) * 12 + (pb.month - pa.month);
}

export function comparePeriods(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function daysInMonth(period: string): number {
  const { year, month } = parsePeriod(period);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-03" → "March 2027". */
export function periodLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/**
 * The last month of a service, or null when it has none (unlimited). An empty duration is NOT zero
 * months: a missing or non-positive `durationMonths` on a FIXED service is a configuration error, and
 * callers validate it before this is used.
 */
export function lastPeriodOf(service: { startPeriod: string; durationType: RecurringDurationType; durationMonths?: number | null }): string | null {
  if (service.durationType === "UNLIMITED") return null;
  const months = service.durationMonths ?? 0;
  if (months < 1) throw new Error("A fixed-duration service needs at least one month");
  return addMonths(service.startPeriod, months - 1);
}

/** 1-based position of a period within the service (start month = 1). */
export function periodIndex(startPeriod: string, period: string): number {
  return monthsBetween(startPeriod, period) + 1;
}

/** Schedule for one month: work opens on the 1st and is due on the delivery day (clamped to the month length). */
export function scheduleFor(
  period: string,
  options: { deliveryDay: number; startPeriod: string; firstStartDate?: string | null; firstDueDate?: string | null }
): { startDate: string; dueDate: string } {
  const day = Math.min(Math.max(1, Math.trunc(options.deliveryDay)), daysInMonth(period));
  const isFirst = period === options.startPeriod;
  const startDate = isFirst && options.firstStartDate ? options.firstStartDate : `${period}-01`;
  const dueDate = isFirst && options.firstDueDate ? options.firstDueDate : `${period}-${String(day).padStart(2, "0")}`;
  return { startDate, dueDate };
}

/**
 * The months that should exist right now, in order, given the service and today's month. Pure: the
 * caller subtracts what is already stored, and a unique index makes the insert idempotent anyway.
 *
 *   FIXED     → every month from start to last, regardless of today.
 *   UNLIMITED → from the month after `generatedThrough` (or the start) up to today + lookahead.
 *
 * Nothing is due for a service that is not ACTIVE.
 */
export function periodsDue(
  service: {
    status: RecurringStatus;
    startPeriod: string;
    durationType: RecurringDurationType;
    durationMonths?: number | null;
    /** Last month already generated, or null when none has been. */
    generatedThrough?: string | null;
  },
  currentPeriod: string,
  lookahead = RECURRING_LOOKAHEAD_MONTHS
): string[] {
  if (service.status !== "ACTIVE") return [];
  const last = lastPeriodOf(service);
  const from = service.generatedThrough ? addMonths(service.generatedThrough, 1) : service.startPeriod;
  const horizon = addMonths(currentPeriod, lookahead);
  // Never past the window (months open as they arrive), and never past a fixed service's last month.
  const end = last && comparePeriods(last, horizon) < 0 ? last : horizon;
  // A service starting later than the window has nothing due until its first month arrives.
  if (comparePeriods(end, service.startPeriod) < 0 || comparePeriods(from, end) > 0) return [];
  const out: string[] = [];
  for (let p = from; comparePeriods(p, end) <= 0 && out.length < MAX_RECURRING_MONTHS; p = addMonths(p, 1)) {
    if (comparePeriods(p, service.startPeriod) >= 0) out.push(p);
  }
  return out;
}

/** Task title for one month: "Poster Design – March 2027". */
export function instanceTitle(serviceTitle: string, period: string): string {
  return `${serviceTitle} – ${periodLabel(period)}`.slice(0, 200);
}

/** Per-month state shown on the recurring service timeline. */
export type MonthState = "COMPLETED" | "IN_REVIEW" | "IN_PROGRESS" | "OVERDUE" | "PENDING" | "UPCOMING" | "ON_HOLD" | "CANCELLED";

export function monthState(
  task: { status: string; dueDate: string | Date | null; startDate: string | Date | null },
  now: Date = new Date()
): MonthState {
  if (task.status === "COMPLETED") return "COMPLETED";
  if (task.status === "CANCELLED") return "CANCELLED";
  const due = task.dueDate ? new Date(task.dueDate) : null;
  if (due && due.getTime() < now.getTime()) return "OVERDUE";
  if (task.status === "IN_REVIEW") return "IN_REVIEW";
  if (task.status === "IN_PROGRESS" || task.status === "CHANGES_REQUESTED") return "IN_PROGRESS";
  if (task.status === "ON_HOLD") return "ON_HOLD";
  const start = task.startDate ? new Date(task.startDate) : null;
  if (start && start.getTime() > now.getTime()) return "UPCOMING";
  return "PENDING";
}

export const MONTH_STATE_LABELS: Record<MonthState, string> = {
  COMPLETED: "Completed",
  IN_REVIEW: "Submitted for review",
  IN_PROGRESS: "In progress",
  OVERDUE: "Overdue",
  PENDING: "Pending",
  UPCOMING: "Upcoming",
  ON_HOLD: "On hold",
  CANCELLED: "Cancelled",
};

export type RecurringProgress = {
  /** Months the service runs for; null when unlimited. */
  totalMonths: number | null;
  generated: number;
  completed: number;
  pending: number;
  overdue: number;
  cancelled: number;
  /** Status of the instance for the current calendar month, if there is one. */
  current: MonthState | null;
  /**
   * Finite services: completed ÷ (total months − cancelled). Unlimited services have no end, so no
   * overall percentage is given (null): show months completed to date and the current month instead.
   */
  percent: number | null;
};

export function recurringProgress(
  service: { durationType: RecurringDurationType; durationMonths?: number | null },
  instances: { period: string; status: string; dueDate: string | Date | null; startDate: string | Date | null }[],
  currentPeriod: string,
  now: Date = new Date()
): RecurringProgress {
  const states = instances.map((i) => ({ period: i.period, state: monthState(i, now) }));
  const completed = states.filter((s) => s.state === "COMPLETED").length;
  const cancelled = states.filter((s) => s.state === "CANCELLED").length;
  const overdue = states.filter((s) => s.state === "OVERDUE").length;
  const pending = states.length - completed - cancelled;
  const totalMonths = service.durationType === "FIXED" ? service.durationMonths ?? null : null;
  const denominator = totalMonths != null ? totalMonths - cancelled : 0;
  return {
    totalMonths,
    generated: states.length,
    completed,
    pending,
    overdue,
    cancelled,
    current: states.find((s) => s.period === currentPeriod)?.state ?? null,
    percent: totalMonths == null ? null : denominator > 0 ? Math.round((completed / denominator) * 100) : 0,
  };
}
