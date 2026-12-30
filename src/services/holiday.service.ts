import "server-only";
import { forbidden, notFound, unprocessable } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth/current-user";
import { HOLIDAY_TYPE_LABELS, type HolidayType } from "@/lib/holidays";
import { hasPermission } from "@/lib/permissions";
import type { z } from "zod";
import type { holidayImportSchema, holidayListQuerySchema, holidaySchema } from "@/lib/validations/holiday";
import { Holiday } from "@/models";
import type { HolidayDTO } from "@/types/dto";
import { iso, toUserRef, USER_REF_FIELDS } from "./mappers";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Input = z.output<typeof holidaySchema>;

/** Admins (settings:manage) keep the calendar; everyone signed in can see it. */
export const canManageHolidays = (user: CurrentUser) => hasPermission(user, "settings:manage");
function assertManager(user: CurrentUser) {
  if (!canManageHolidays(user)) throw forbidden("Only an administrator can change the holiday calendar");
}

const toDTO = (h: any): HolidayDTO => ({
  id: String(h._id),
  date: h.day,
  name: h.name,
  type: h.type as HolidayType,
  officeClosed: !!h.officeClosed,
  note: h.note ?? "",
  source: h.source,
  updatedBy: toUserRef(h.updatedBy),
  updatedAt: iso(h.updatedAt)!,
});

export async function listHolidays(query: z.output<typeof holidayListQuerySchema>): Promise<HolidayDTO[]> {
  const from = query.from ?? (query.year ? `${query.year}-01-01` : undefined);
  const to = query.to ?? (query.year ? `${query.year}-12-31` : undefined);
  const filter: Record<string, unknown> = {};
  if (from || to) filter.day = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const rows = await Holiday.find(filter).sort({ day: 1, name: 1 }).limit(2000).populate("updatedBy", USER_REF_FIELDS).lean();
  return rows.map(toDTO);
}

function duplicate(err: any, input: { date?: string; name?: string }): never {
  if (err?.code === 11000) throw unprocessable(`${input.name} is already on ${input.date}`, { name: "Already on the calendar for that day" });
  throw err;
}

export async function createHoliday(user: CurrentUser, input: Input): Promise<HolidayDTO> {
  assertManager(user);
  let doc: any;
  try {
    doc = await Holiday.create({ day: input.date, name: input.name, nameKey: input.name.toLowerCase(), type: input.type, officeClosed: input.officeClosed, note: input.note, source: "MANUAL", createdBy: oid(user.id), updatedBy: oid(user.id) });
  } catch (err) {
    duplicate(err, input);
  }
  await recordAudit({ actorId: user.id, action: "holiday.create", entityType: "Holiday", entityId: doc._id, summary: `Added holiday ${input.name} on ${input.date}${input.officeClosed ? " (office closed)" : ""}` });
  return toDTO(await Holiday.findById(doc._id).populate("updatedBy", USER_REF_FIELDS).lean());
}

export async function updateHoliday(user: CurrentUser, id: string, input: Partial<Input>): Promise<HolidayDTO> {
  assertManager(user);
  const before: any = await Holiday.findById(id).lean();
  if (!before) throw notFound("Holiday not found");
  const set: Record<string, unknown> = { source: "MANUAL", updatedBy: oid(user.id) };
  if (input.date !== undefined) set.day = input.date;
  if (input.name !== undefined) { set.name = input.name; set.nameKey = input.name.toLowerCase(); }
  if (input.type !== undefined) set.type = input.type;
  if (input.officeClosed !== undefined) set.officeClosed = input.officeClosed;
  if (input.note !== undefined) set.note = input.note;
  try {
    await Holiday.updateOne({ _id: before._id }, { $set: set });
  } catch (err) {
    duplicate(err, { date: input.date ?? before.day, name: input.name ?? before.name });
  }
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, field] of [["date", "day"], ["name", "name"], ["type", "type"], ["officeClosed", "officeClosed"], ["note", "note"]] as const) {
    const to = (input as any)[k];
    if (to !== undefined && to !== before[field]) changes[k] = { from: before[field], to };
  }
  if (Object.keys(changes).length) await recordAudit({ actorId: user.id, action: "holiday.update", entityType: "Holiday", entityId: before._id, summary: `Changed holiday ${before.name} (${before.day})`, changes });
  return toDTO(await Holiday.findById(before._id).populate("updatedBy", USER_REF_FIELDS).lean());
}

export async function deleteHoliday(user: CurrentUser, id: string): Promise<void> {
  assertManager(user);
  const h: any = await Holiday.findByIdAndDelete(id).lean();
  if (!h) throw notFound("Holiday not found");
  await recordAudit({ actorId: user.id, action: "holiday.delete", entityType: "Holiday", entityId: h._id, summary: `Removed holiday ${h.name} on ${h.day}` });
}

/**
 * Adds a sheet's holidays. A day + name already on the calendar is updated to match the sheet (type, office
 * closed, note); everything else on the calendar is left as it is, so uploading again never loses days added
 * by hand. Returns what happened, for the confirmation.
 */
export async function importHolidays(user: CurrentUser, input: z.output<typeof holidayImportSchema>, opts: { source?: "UPLOAD" | "MANUAL"; audit?: boolean } = {}): Promise<{ created: number; updated: number; unchanged: number }> {
  assertManager(user);
  const source = opts.source ?? "UPLOAD";
  const keys = input.rows.map((r) => ({ day: r.date, nameKey: r.name.toLowerCase() }));
  const existing: any[] = await Holiday.find({ $or: keys }).lean();
  const byKey = new Map(existing.map((h) => [`${h.day}|${h.nameKey}`, h]));
  let created = 0, updated = 0, unchanged = 0;
  const ops: any[] = [];
  for (const r of input.rows) {
    const nameKey = r.name.toLowerCase();
    const old = byKey.get(`${r.date}|${nameKey}`);
    if (!old) {
      created++;
      ops.push({ updateOne: { filter: { day: r.date, nameKey }, update: { $setOnInsert: { day: r.date, nameKey, name: r.name, type: r.type, officeClosed: r.officeClosed, note: r.note, source, createdBy: oid(user.id), updatedBy: oid(user.id) } }, upsert: true } });
    } else if (old.type !== r.type || !!old.officeClosed !== r.officeClosed || (old.note ?? "") !== r.note || old.name !== r.name) {
      updated++;
      ops.push({ updateOne: { filter: { _id: old._id }, update: { $set: { name: r.name, type: r.type, officeClosed: r.officeClosed, note: r.note, source, updatedBy: oid(user.id) } } } });
    } else unchanged++;
  }
  if (ops.length) await Holiday.bulkWrite(ops, { ordered: false });
  const years = [...new Set(input.rows.map((r) => r.date.slice(0, 4)))].sort().join(", ");
  if (opts.audit !== false) await recordAudit({ actorId: user.id, action: "holiday.import", entityType: "Holiday", summary: `Uploaded the holiday list (${years}): ${created} added, ${updated} updated, ${unchanged} unchanged` });
  return { created, updated, unchanged };
}

/** Plain-language label, e.g. for the calendar tooltip. */
export const holidayLabel = (h: { name: string; type: HolidayType; officeClosed: boolean }) => `${h.name}${h.officeClosed ? " · office closed" : ` · ${HOLIDAY_TYPE_LABELS[h.type]}`}`;

/**
 * Applies a typed command once the administrator has confirmed its preview (lib/holiday-command.ts works out the
 * days in the browser; this only does what was shown): add days (merged like an upload), remove entries, or make
 * entries working days (office open, still listed). One audit entry records the command as typed.
 */
export async function applyHolidayCommand(user: CurrentUser, input: { command: string; add: Input[]; removeIds: string[]; openIds: string[] }): Promise<{ created: number; updated: number; removed: number; opened: number }> {
  assertManager(user);
  let created = 0, updated = 0;
  if (input.add.length) ({ created, updated } = await importHolidays(user, { rows: input.add }, { source: "MANUAL", audit: false }));
  const removed = input.removeIds.length ? (await Holiday.deleteMany({ _id: { $in: input.removeIds.map(oid) } })).deletedCount ?? 0 : 0;
  const opened = input.openIds.length ? (await Holiday.updateMany({ _id: { $in: input.openIds.map(oid) }, officeClosed: true }, { $set: { officeClosed: false, source: "MANUAL", updatedBy: oid(user.id) } })).modifiedCount : 0;
  await recordAudit({ actorId: user.id, action: "holiday.command", entityType: "Holiday", summary: `Holiday command "${input.command}": ${created} added, ${updated} updated, ${removed} removed, ${opened} made working days` });
  return { created, updated, removed, opened };
}
