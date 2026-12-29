/** Pure unit checks for monthly recurring services (src/lib/recurring.ts). No app, database or network needed. */
import assert from "node:assert/strict";
import {
  addMonths,
  instanceTitle,
  lastPeriodOf,
  monthState,
  monthsBetween,
  periodIndex,
  periodLabel,
  periodOf,
  periodsDue,
  recurringProgress,
  scheduleFor,
} from "../src/lib/recurring";
import { createRecurringServiceSchema } from "../src/lib/validations/recurring";

let n = 0;
const t = (label: string, fn: () => void) => { fn(); n++; console.log(`PASS ${label}`); };
const fixed = (startPeriod: string, durationMonths: number, generatedThrough: string | null = null) =>
  ({ status: "ACTIVE" as const, startPeriod, durationType: "FIXED" as const, durationMonths, generatedThrough });
const unlimited = (startPeriod: string, generatedThrough: string | null = null) =>
  ({ status: "ACTIVE" as const, startPeriod, durationType: "UNLIMITED" as const, durationMonths: null, generatedThrough });
const base = { title: "Poster Design", department: "a".repeat(24), startPeriod: "2027-01", deliveryDay: 25 };

t("month arithmetic crosses year boundaries", () => {
  assert.equal(addMonths("2026-11", 3), "2027-02");
  assert.equal(addMonths("2027-01", -1), "2026-12");
  assert.equal(monthsBetween("2026-12", "2027-03"), 3);
  // Months turn over at midnight India time (default business time zone), not midnight UTC.
  assert.equal(periodOf(new Date("2027-03-31T18:29:59Z")), "2027-03", "11:59 PM IST on 31 March");
  assert.equal(periodOf(new Date("2027-03-31T18:30:00Z")), "2027-04", "midnight IST on 1 April");
  assert.equal(periodOf(new Date("2027-03-01T00:00:00Z")), "2027-03", "a stored day (UTC midnight) keeps its month");
  assert.equal(periodLabel("2027-02"), "February 2027");
});

t("3-month service: one month at a time, each opening when its month starts", () => {
  assert.deepEqual(periodsDue(fixed("2027-01", 3), "2026-12"), [], "nothing before it starts");
  assert.deepEqual(periodsDue(fixed("2027-01", 3), "2027-01"), ["2027-01"], "January only, not February yet");
  assert.deepEqual(periodsDue(fixed("2027-01", 3, "2027-01"), "2027-02"), ["2027-02"]);
  assert.deepEqual(periodsDue(fixed("2027-01", 3, "2027-03"), "2027-05"), [], "never past its last month");
});

t("6-month service from January: titled per month, month 3 is March", () => {
  assert.deepEqual(periodsDue(fixed("2027-01", 6, "2027-02"), "2027-03").map(periodLabel), ["March 2027"]);
  assert.equal(instanceTitle("Poster Design", "2027-03"), "Poster Design – March 2027");
  assert.equal(periodIndex("2027-01", "2027-03"), 3);
});

t("12-month service crossing a year has correct month/year", () => {
  assert.deepEqual(periodsDue(fixed("2026-08", 12, "2026-12"), "2027-01"), ["2027-01"]);
  assert.equal(lastPeriodOf(fixed("2026-08", 12)), "2027-07");
});

t("a month missed while nobody opened the app is still created (catch-up), never a future one", () => {
  assert.deepEqual(periodsDue(fixed("2027-01", 6, "2027-01"), "2027-03"), ["2027-02", "2027-03"]);
  assert.deepEqual(periodsDue(unlimited("2027-01", "2027-01"), "2027-03"), ["2027-02", "2027-03"]);
});

t("unlimited service: only the current month, never next month early, never an infinite list", () => {
  assert.deepEqual(periodsDue(unlimited("2027-01"), "2027-01"), ["2027-01"]);
  assert.equal(lastPeriodOf(unlimited("2027-01")), null);
});

t("unlimited service tops up month by month as time passes", () => {
  assert.deepEqual(periodsDue(unlimited("2027-01", "2027-02"), "2027-03"), ["2027-03"]);
  assert.deepEqual(periodsDue(unlimited("2027-01", "2027-03"), "2027-02"), []);
});

t("a service starting later waits for its first month", () => {
  assert.deepEqual(periodsDue(unlimited("2027-06"), "2027-05"), []);
  assert.deepEqual(periodsDue(unlimited("2027-06"), "2027-06"), ["2027-06"]);
});

t("no duplicates: re-running after generation produces nothing new", () => {
  assert.deepEqual(periodsDue(fixed("2027-01", 3, "2027-02"), "2027-02"), []);
  assert.deepEqual(periodsDue(unlimited("2027-01", "2027-02"), "2027-02"), []);
});

t("paused, cancelled or ended services generate nothing", () => {
  for (const status of ["PAUSED", "CANCELLED", "ENDED"] as const) {
    assert.deepEqual(periodsDue({ ...unlimited("2027-01"), status }, "2027-01"), []);
    assert.deepEqual(periodsDue({ ...fixed("2027-01", 3), status }, "2027-01"), []);
  }
});

t("delivery day is clamped to short months; month 1 can be overridden", () => {
  const opts = { deliveryDay: 31, startPeriod: "2027-01", firstDueDate: "2027-01-15" };
  assert.deepEqual(scheduleFor("2027-01", opts), { startDate: "2027-01-01", dueDate: "2027-01-15" });
  assert.deepEqual(scheduleFor("2027-02", opts), { startDate: "2027-02-01", dueDate: "2027-02-28" });
  assert.equal(scheduleFor("2028-02", opts).dueDate, "2028-02-29");
  assert.equal(scheduleFor("2027-04", opts).dueDate, "2027-04-30");
});

t("empty duration means unlimited, not zero months", () => {
  for (const durationMonths of [undefined, null, ""]) {
    assert.equal(createRecurringServiceSchema.parse({ ...base, durationMonths }).durationMonths, null);
  }
  assert.equal(createRecurringServiceSchema.parse({ ...base, durationMonths: "6" }).durationMonths, 6);
  assert.equal(createRecurringServiceSchema.safeParse({ ...base, durationMonths: 0 }).success, false);
  assert.throws(() => lastPeriodOf({ startPeriod: "2027-01", durationType: "FIXED", durationMonths: 0 }));
});

t("first due date must fall in the start month", () => {
  assert.equal(createRecurringServiceSchema.safeParse({ ...base, firstDueDate: "2027-02-05" }).success, false);
  assert.equal(createRecurringServiceSchema.safeParse({ ...base, firstDueDate: "2027-01-05" }).success, true);
});

const now = new Date("2027-03-10T12:00:00Z");
const task = (period: string, status: string, due = `${period}-25T23:59:59Z`) => ({ period, status, startDate: `${period}-01T00:00:00Z`, dueDate: due });

t("each month has its own state; completing one leaves the others", () => {
  assert.equal(monthState(task("2027-01", "COMPLETED"), now), "COMPLETED");
  assert.equal(monthState(task("2027-02", "TODO"), now), "OVERDUE");
  assert.equal(monthState(task("2027-03", "IN_PROGRESS"), now), "IN_PROGRESS");
  assert.equal(monthState(task("2027-03", "IN_REVIEW"), now), "IN_REVIEW");
  assert.equal(monthState(task("2027-03", "CHANGES_REQUESTED"), now), "IN_PROGRESS");
  assert.equal(monthState(task("2027-03", "TODO"), now), "PENDING");
  assert.equal(monthState(task("2027-04", "TODO"), now), "UPCOMING");
  assert.equal(monthState(task("2027-02", "COMPLETED", "2027-02-01T00:00:00Z"), now), "COMPLETED", "a finished month is never overdue");
});

t("finite progress = completed ÷ (months − cancelled); upcoming never counts", () => {
  const months = [task("2027-01", "COMPLETED"), task("2027-02", "COMPLETED"), task("2027-03", "IN_PROGRESS"), task("2027-04", "TODO"), task("2027-05", "TODO"), task("2027-06", "TODO")];
  const p = recurringProgress({ durationType: "FIXED", durationMonths: 6 }, months, "2027-03", now);
  assert.equal(p.completed, 2);
  assert.equal(p.pending, 4);
  assert.equal(p.overdue, 0);
  assert.equal(p.percent, 33);
  assert.equal(p.current, "IN_PROGRESS");
  const withCancel = recurringProgress({ durationType: "FIXED", durationMonths: 6 }, [...months.slice(0, 4), task("2027-05", "CANCELLED"), task("2027-06", "CANCELLED")], "2027-03", now);
  assert.equal(withCancel.percent, 50);
});

t("unlimited progress never claims a percentage", () => {
  const p = recurringProgress({ durationType: "UNLIMITED", durationMonths: null }, [task("2027-02", "COMPLETED"), task("2027-03", "COMPLETED")], "2027-03", now);
  assert.equal(p.percent, null);
  assert.equal(p.totalMonths, null);
  assert.equal(p.completed, 2);
});

console.log(`\n${n} recurring-service checks passed`);
