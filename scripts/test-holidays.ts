/** Holiday calendar: sheet reading rules and the service, against a disposable in-memory database. */
/* eslint-disable @typescript-eslint/no-explicit-any -- test inputs are built loosely on purpose */
import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { CurrentUser } from "@/lib/auth/current-user";
import type { RoleKey } from "@/lib/constants";
import { parseHolidayCommand, type CommandPlan } from "@/lib/holiday-command";
import { holidaySummary, holidayTemplateCsv, parseCsv, parseHolidaySheet, toDay, toYes, weekdayName } from "@/lib/holidays";

async function main() {
  const require = createRequire(import.meta.url);
  const markerPath = require.resolve("server-only");
  const marker = new Module(markerPath);
  marker.exports = {}; marker.loaded = true; require.cache[markerPath] = marker;
  let count = 0;
  const check = async (name: string, work: () => void | Promise<void>) => { await work(); count++; console.log(`PASS ${name}`); };

  // The reference sheet: a title, a note, a summary line, a blank row, then the header and the holidays.
  const reference: unknown[][] = [
    ["Our company holiday list 2027"],
    ["Choose Yes for the days your office is closed. Add your own days at the bottom."],
    ["Days your office is closed", 3, null, "On a Saturday or Sunday", 2],
    [],
    ["Date", "Day", "Holiday or festival", "Type", "Office closed?", "Note"],
    [new Date(Date.UTC(2027, 8, 4)), "Saturday", "Ganesh Chaturthi", "Restricted", "No", null],
    ["2 Oct 2027", "Saturday", "Gandhi Jayanti", "Gazetted", "Yes", null],
    ["28 Oct 2027", "Thursday", "Naraka Chaturdashi (Chhoti Diwali)", "Restricted", "No", "Diwali in parts of South India"],
    [46689, "", "Diwali", "Gazetted", "yes", ""],
    [null, null, null, null, null, null],
    ["31/12/2027", "Friday", "New Year's Eve", "Other", "No", null],
    ["32 Dec 2027", "", "Bad date", "", "", ""],
    ["2 Oct 2027", "Saturday", "Gandhi Jayanti", "Gazetted", "Yes", null],
    ["5 Nov 2027", "", "", "", "", ""],
  ];

  await check("reads the reference layout: skips the title rows, finds the header, reads every holiday", () => {
    const p = parseHolidaySheet(reference);
    assert.equal(p.problem, null);
    assert.deepEqual(p.found, ["date", "day", "name", "type", "closed", "note"]);
    assert.deepEqual(p.rows.map((r) => [r.date, r.name, r.type, r.officeClosed]), [
      ["2027-09-04", "Ganesh Chaturthi", "RESTRICTED", false],
      ["2027-10-02", "Gandhi Jayanti", "GAZETTED", true],
      ["2027-10-28", "Naraka Chaturdashi (Chhoti Diwali)", "RESTRICTED", false],
      ["2027-10-29", "Diwali", "GAZETTED", true],
      ["2027-12-31", "New Year's Eve", "OTHER", false],
    ]);
    assert.equal(p.rows[2].note, "Diwali in parts of South India");
    assert.equal(p.rows[1].line, 7, "line numbers match the sheet");
    assert.equal(p.errors.length, 3, "bad date, a duplicate and a row without a name are reported");
    assert.match(p.errors[0].message, /Row 12/);
    assert.match(p.errors[1].message, /twice/);
    assert.match(p.errors[2].message, /name is empty/);
  });

  await check("dates: Excel cells, Excel day numbers and written dates (day first)", () => {
    assert.equal(toDay(new Date(Date.UTC(2027, 0, 26))), "2027-01-26");
    assert.equal(toDay(46689), "2027-10-29");
    assert.equal(toDay("26 January 2027"), "2027-01-26");
    assert.equal(toDay("26-Jan-2027"), "2027-01-26");
    assert.equal(toDay("04/09/2027"), "2027-09-04", "day/month/year");
    assert.equal(toDay("2027-09-04"), "2027-09-04");
    assert.equal(toDay("Sep 4, 2027"), "2027-09-04");
    assert.equal(toDay("4th Sep 2027"), "2027-09-04");
    assert.equal(toDay("2027-02-30"), null);
    assert.equal(toDay("soon"), null);
    assert.equal(weekdayName("2027-10-02"), "Saturday");
  });

  await check("Yes/No, missing header and the summary like the sheet", () => {
    assert.deepEqual(["Yes", "y", "TRUE", "1", "Closed", "No", "", "maybe"].map(toYes), [true, true, true, true, true, false, false, false]);
    assert.match(parseHolidaySheet([["Name", "When"], ["Diwali", "29 Oct 2027"]]).problem!, /header row/);
    const minimal = parseHolidaySheet([["Date", "Holiday"], ["29 Oct 2027", "Diwali"]]);
    assert.deepEqual(minimal.rows.map((r) => [r.date, r.type, r.officeClosed]), [["2027-10-29", "OTHER", false]], "only the required columns");
    assert.deepEqual(holidaySummary([{ date: "2027-10-02", officeClosed: true }, { date: "2027-10-29", officeClosed: true }, { date: "2027-09-04", officeClosed: false }]), { total: 3, closed: 2, closedOnWeekend: 1 });
  });

  await check("the downloadable template reads back cleanly; CSV quotes and commas are handled", () => {
    const back = parseHolidaySheet(parseCsv(holidayTemplateCsv(2027)));
    assert.equal(back.problem, null);
    assert.deepEqual(back.rows.map((r) => r.name), ["Republic Day", "Gandhi Jayanti", "Makar Sankranti / Pongal"]);
    assert.deepEqual(parseCsv('Date,Holiday,Note\r\n2 Oct 2027,"Gandhi, Jayanti","said ""hi"""\n'), [["Date", "Holiday", "Note"], ["2 Oct 2027", "Gandhi, Jayanti", 'said "hi"']]);
  });

  const plan = (text: string, year = 2027) => {
    const r = parseHolidayCommand(text, year);
    assert.ok(r.ok, `"${text}" should be understood: ${!r.ok ? r.message : ""}`);
    return r as CommandPlan;
  };

  await check("commands: weekday rules (all Sundays, 2nd & 4th Saturday, alternate, last Friday, weekends, month ranges)", () => {
    const sundays = plan("All Sundays leave");
    assert.equal(sundays.action, "add");
    assert.equal(sundays.dates.length, 52);
    assert.ok(sundays.dates.every((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0));
    assert.equal(sundays.name, "Weekly off (Sunday)");
    assert.equal(sundays.officeClosed, true);
    const sat = plan("2nd and 4th Saturday off");
    assert.equal(sat.dates.length, 24);
    assert.deepEqual(sat.dates.slice(0, 2), ["2027-01-09", "2027-01-23"], "2nd and 4th Saturday of January 2027");
    assert.deepEqual(plan("second & fourth saturdays leave").dates, sat.dates);
    assert.deepEqual(plan("alternate saturdays off").dates, sat.dates);
    assert.match(plan("alternate saturdays off").notes[0], /2nd and 4th/);
    assert.equal(plan("last friday of every month off").dates[0], "2027-01-29");
    assert.equal(plan("weekends off in 2028").dates.length, 105 + 1, "2028 has 53 Saturdays and 53 Sundays");
    assert.ok(plan("weekends off in 2028").dates.every((d) => d.startsWith("2028")));
    assert.equal(plan("2nd and 4th Saturday off from April to December").dates.length, 18);
    assert.equal(plan("every saturday in march and april").dates.length, 8);
    assert.equal(plan("all sundays leave except in december").dates.length, 48);
  });

  await check("commands: dates, ranges, names, optional and working days", () => {
    const yearEnd = plan("25 Dec to 31 Dec leave as Year-end break");
    assert.equal(yearEnd.dates.length, 7);
    assert.equal(yearEnd.name, "Year-end break");
    assert.deepEqual(plan("25-31 dec off").dates, yearEnd.dates);
    const pongal = plan("14 Jan Pongal as optional holiday");
    assert.deepEqual([pongal.dates, pongal.name, pongal.type, pongal.officeClosed], [["2027-01-14"], "Pongal", "RESTRICTED", false]);
    assert.equal(plan("mark 15/08 as Independence Day").name, "Independence Day");
    assert.equal(plan('3 Nov "Office anniversary"').name, "Office anniversary");
    const eve = plan("Dec 24 christmas eve office open");
    assert.deepEqual([eve.action, eve.name, eve.officeClosed], ["add", "Christmas Eve", false], "listed, office open");
    assert.deepEqual([plan("Make 2 Oct a working day").action, plan("Make 2 Oct a working day").dates], ["open", ["2027-10-02"]]);
    const rm = plan("Remove all Sunday leave");
    assert.deepEqual([rm.action, rm.weekdayRule, rm.dates.length], ["remove", true, 52]);
    assert.deepEqual(plan("cancel 2nd saturday off in May").dates, ["2027-05-08"]);
  });

  await check("commands it can't read get a clear answer, never a guess", () => {
    for (const text of ["holiday tomorrow", "30 feb leave", "make it nice", "every day in May"]) {
      const r = parseHolidayCommand(text, 2027);
      assert.equal(r.ok, false, text);
      if (!r.ok) assert.ok(r.message.length > 10 && r.examples.length > 3);
    }
  });

  const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri("holidays");
  try {
    const { connectDB } = await import("@/lib/db");
    const { getRoleByKey } = await import("@/lib/roles");
    const { Holiday, User } = await import("@/models");
    const access = await import("@/services/user-access.service");
    const svc = await import("@/services/holiday.service");
    const { holidayImportSchema, holidayListQuerySchema, holidaySchema } = await import("@/lib/validations/holiday");
    await connectDB();
    await getRoleByKey("SUPER_ADMIN");
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
    const create = async (key: string, role: RoleKey) => String((await User.create({ name: key, email: `${key}@example.test`, employeeId: key, passwordHash: "x", role: (await getRoleByKey(role)).id }))._id);
    const as = async (id: string): Promise<CurrentUser> => {
      const u: any = await User.findById(id).populate("role").lean();
      return { id, name: u.name, email: u.email, employeeId: u.employeeId, designation: "", avatarUrl: "", role: u.role.key, roleName: u.role.name, roleLevel: u.role.level, departmentId: null, permissions: await access.getEffectivePermissions(id), modules: null };
    };
    const admin = await as(await create("admin", "SUPER_ADMIN"));
    const staff = await as(await create("staff", "EMPLOYEE"));
    const rows = parseHolidaySheet(reference).rows.map(({ date, name, type, officeClosed, note }) => ({ date, name, type, officeClosed, note }));
    const list = (q: Record<string, unknown>) => svc.listHolidays(holidayListQuerySchema.parse(q));

    await check("admin uploads the sheet; everyone can read the year", async () => {
      assert.deepEqual(await svc.importHolidays(admin, holidayImportSchema.parse({ rows })), { created: 5, updated: 0, unchanged: 0 });
      const year = await list({ year: 2027 });
      assert.equal(year.length, 5);
      assert.deepEqual(year.map((h) => h.date), [...year.map((h) => h.date)].sort(), "in date order");
      assert.equal((await list({ year: 2026 })).length, 0);
      assert.equal((await list({ from: "2027-10-01", to: "2027-10-31" })).length, 3, "a month, for the title-bar calendar");
    });

    await check("uploading again updates what changed and keeps days added by hand", async () => {
      const extra = await svc.createHoliday(admin, holidaySchema.parse({ date: "2027-08-15", name: "Independence Day", type: "GAZETTED", officeClosed: true }));
      assert.equal(extra.source, "MANUAL");
      const changed = rows.map((r) => (r.name === "Diwali" ? { ...r, note: "Two days off" } : r));
      assert.deepEqual(await svc.importHolidays(admin, holidayImportSchema.parse({ rows: changed })), { created: 0, updated: 1, unchanged: 4 });
      assert.equal((await Holiday.findOne({ name: "Diwali" }).lean() as any).note, "Two days off");
      assert.ok(await Holiday.exists({ name: "Independence Day" }), "manual day not removed");
    });

    await check("manual changes: mark the office closed, rename, no duplicates, remove", async () => {
      const ganesh = (await list({ year: 2027 })).find((h) => h.name === "Ganesh Chaturthi")!;
      const updated = await svc.updateHoliday(admin, ganesh.id, { officeClosed: true });
      assert.equal(updated.officeClosed, true);
      assert.equal(updated.source, "MANUAL");
      await assert.rejects(svc.createHoliday(admin, holidaySchema.parse({ date: "2027-10-02", name: "gandhi jayanti" })), /already/);
      await svc.deleteHoliday(admin, ganesh.id);
      assert.equal(await Holiday.exists({ _id: ganesh.id }), null);
    });

    await check("applying a command: add every Sunday, then remove only the weekly offs, then a working day", async () => {
      const sundays = plan("All Sundays leave");
      const rowsFor = (p: CommandPlan) => p.dates.map((date) => ({ date, name: p.name, type: p.type, officeClosed: p.officeClosed, note: "" }));
      await svc.createHoliday(admin, holidaySchema.parse({ date: "2027-10-31", name: "Bhai Duj", type: "RESTRICTED" })); // a festival on a Sunday
      const added = await svc.applyHolidayCommand(admin, { command: "All Sundays leave", add: rowsFor(sundays), removeIds: [], openIds: [] });
      assert.equal(added.created, 52);
      assert.equal((await svc.applyHolidayCommand(admin, { command: "All Sundays leave", add: rowsFor(sundays), removeIds: [], openIds: [] })).created, 0, "running it twice adds nothing");
      const year = await list({ year: 2027 });
      const weeklyOff = year.filter((h) => /\boff\b/i.test(h.name) && sundays.dates.includes(h.date));
      assert.equal(weeklyOff.length, 52);
      const removed = await svc.applyHolidayCommand(admin, { command: "Remove all Sunday leave", add: [], removeIds: weeklyOff.map((h) => h.id), openIds: [] });
      assert.equal(removed.removed, 52);
      assert.ok(await Holiday.exists({ name: "Bhai Duj" }), "the festival on a Sunday stays");
      const gandhi = (await list({ year: 2027 })).find((h) => h.name === "Gandhi Jayanti")!;
      assert.equal(gandhi.officeClosed, true);
      assert.equal((await svc.applyHolidayCommand(admin, { command: "Make 2 Oct a working day", add: [], removeIds: [], openIds: [gandhi.id] })).opened, 1);
      const after = (await list({ year: 2027 })).find((h) => h.name === "Gandhi Jayanti")!;
      assert.deepEqual([after.officeClosed, after.source], [false, "MANUAL"], "still listed, office open");
      await assert.rejects(svc.applyHolidayCommand(staff, { command: "All Sundays leave", add: rowsFor(sundays), removeIds: [], openIds: [] }), /administrator/);
    });

    await check("only an administrator can change the calendar", async () => {
      await assert.rejects(svc.createHoliday(staff, holidaySchema.parse({ date: "2027-12-25", name: "Christmas" })), /administrator/);
      await assert.rejects(svc.importHolidays(staff, holidayImportSchema.parse({ rows })), /administrator/);
      const any = (await list({ year: 2027 }))[0];
      await assert.rejects(svc.updateHoliday(staff, any.id, { officeClosed: false }), /administrator/);
      await assert.rejects(svc.deleteHoliday(staff, any.id), /administrator/);
      assert.throws(() => holidaySchema.parse({ date: "2027-02-30", name: "Bad" }), /real date/);
    });
  } finally {
    await mongoose.disconnect();
    await server.stop();
  }
  console.log(`\n${count} holiday checks passed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
