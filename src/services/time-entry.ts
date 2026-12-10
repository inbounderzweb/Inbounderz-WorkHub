import "server-only";
import type { Model } from "mongoose";
import { conflict, notFound, unprocessable } from "@/lib/api";
import type { EditTimeEntryInput } from "@/lib/validations/time-entry";
import type { TaskTimeLogDTO } from "@/types/dto";
import { iso, toUserRef } from "./mappers";
import { oid } from "./scope";

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX_SESSION_SECONDS = 24 * 60 * 60;

/** Time corrections are recorded in activity but not shown there; this matches every message they write. */
export const HIDE_TIME_EDITS = { message: { $not: /^(Changed a time entry|Added time)(:|$)/ } };

export function toTimeLogDTO(l: any, canEdit: boolean): TaskTimeLogDTO {
  return {
    id: l._id.toString(),
    user: toUserRef(l.user),
    startedAt: iso(l.startedAt)!,
    endedAt: iso(l.endedAt)!,
    seconds: l.seconds ?? 0,
    pauseReason: l.pauseReason ?? "",
    endKind: (l.endKind ?? "PAUSED") as "PAUSED" | "AUTO",
    canEdit,
    added: l.addedBy ? { by: toUserRef(l.addedBy) } : null,
    edited: l.editedAt ? { by: toUserRef(l.editedBy), at: iso(l.editedAt)!, reason: l.editReason ?? "", originalSeconds: l.originalSeconds ?? 0 } : null,
  };
}

export function findTimeEntry(doc: any, entryId: string): any {
  const entry = (doc.timeLog ?? []).find((l: any) => String(l._id) === entryId);
  if (!entry) throw notFound("Time entry not found");
  return entry;
}

function sessionOf(input: EditTimeEntryInput) {
  const startedAt = new Date(input.startedAt);
  const endedAt = new Date(input.endedAt);
  const seconds = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
  if (seconds <= 0) throw unprocessable("The end time must be after the start time", { endedAt: "Must be after the start" });
  if (seconds > MAX_SESSION_SECONDS) throw unprocessable("One entry can't be longer than 24 hours", { endedAt: "Longer than 24 hours" });
  // A minute of leeway for clocks that run slightly ahead.
  if (endedAt.getTime() > Date.now() + 60_000) throw unprocessable("Time can't be logged in the future", { endedAt: "In the future" });
  return { startedAt, endedAt, seconds };
}

/** Appends a hand-typed session for `workerId` and adds it to the total. Callers check who may add. */
export async function addTimeEntry(model: Model<any>, docId: unknown, workerId: unknown, input: EditTimeEntryInput, editorId: string): Promise<{ seconds: number; totalSeconds: number }> {
  const session = sessionOf(input);
  const updated: any = await model.findOneAndUpdate(
    { _id: docId },
    {
      $push: { timeLog: { ...session, user: workerId, pauseReason: input.reason, addedBy: oid(editorId) } },
      $inc: { "timer.totalSeconds": session.seconds },
    },
    { returnDocument: "after" }
  );
  if (!updated) throw notFound();
  return { seconds: session.seconds, totalSeconds: updated.timer?.totalSeconds ?? 0 };
}

/**
 * Rewrites one finished session and moves the total by the difference. Matches on the old times, so two
 * people editing the same entry can't both apply their difference. Callers check who may edit.
 */
export async function applyTimeEdit(model: Model<any>, docId: unknown, entry: any, input: EditTimeEntryInput, editorId: string): Promise<{ seconds: number; totalSeconds: number }> {
  const { startedAt, endedAt, seconds } = sessionOf(input);

  const updated: any = await model.findOneAndUpdate(
    { _id: docId, timeLog: { $elemMatch: { _id: entry._id, startedAt: entry.startedAt, endedAt: entry.endedAt } } },
    {
      $set: {
        "timeLog.$.startedAt": startedAt,
        "timeLog.$.endedAt": endedAt,
        "timeLog.$.seconds": seconds,
        "timeLog.$.originalSeconds": entry.originalSeconds ?? entry.seconds,
        "timeLog.$.editedAt": new Date(),
        "timeLog.$.editedBy": oid(editorId),
        "timeLog.$.editReason": input.reason,
      },
      $inc: { "timer.totalSeconds": seconds - (entry.seconds ?? 0) },
    },
    { returnDocument: "after" }
  );
  if (!updated) throw conflict("This time entry was just changed. Reload and try again.");
  return { seconds, totalSeconds: updated.timer?.totalSeconds ?? 0 };
}
