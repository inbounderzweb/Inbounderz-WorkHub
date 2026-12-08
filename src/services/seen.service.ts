import "server-only";
import { Counter, SeenItem, User } from "@/models";
import { oid } from "./scope";

export type SeenKind = "ticket" | "task" | "project" | "client" | "employee" | "department";

/** Records that the user opened this item. Fire and forget: a failure here must never break the page. */
export function markSeen(userId: string, kind: SeenKind, id: unknown): void {
  void SeenItem.updateOne({ user: oid(userId), kind, entity: oid(String(id)) }, { $set: { at: new Date() } }, { upsert: true }).catch((err) => console.error("[seen] failed", err));
}

/** How many of these items changed after the user last opened them (or were never opened). `items` maps id -> last change. */
export async function countUnseen(userId: string, kind: SeenKind, items: Map<string, Date>): Promise<number> {
  if (!items.size) return 0;
  const seen = await SeenItem.find({ user: oid(userId), kind, entity: { $in: [...items.keys()].map(oid) } }).select("entity at").lean();
  const at = new Map(seen.map((s) => [String(s.entity), s.at.getTime()]));
  let n = 0;
  for (const [id, changed] of items) if ((at.get(id) ?? 0) < changed.getTime()) n++;
  return n;
}

/** Folds rows into an id -> latest change map. */
export function latest(map: Map<string, Date>, id: unknown, at: Date | undefined): void {
  const key = String(id);
  const d = at ?? new Date(0);
  const cur = map.get(key);
  if (!cur || cur < d) map.set(key, d);
}

const BASELINE = "seen:newRecordsSince";

/**
 * Records created after this moment can show as "new" to this user. It is the later of when new-record
 * badges were first switched on (so existing data isn't all flagged) and when the user's account was created.
 */
export async function newRecordsSince(userId: string): Promise<Date> {
  await Counter.updateOne({ _id: BASELINE }, { $setOnInsert: { seq: Date.now() } }, { upsert: true });
  const [baseline, user] = await Promise.all([Counter.findById(BASELINE).lean(), User.findById(userId).select("createdAt").lean()]);
  return new Date(Math.max(baseline!.seq, user?.createdAt?.getTime() ?? 0));
}
