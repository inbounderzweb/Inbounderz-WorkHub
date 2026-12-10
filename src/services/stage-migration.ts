import "server-only";
import { suggestStage } from "@/lib/stages";
import { Project, Task } from "@/models";
import { resolveStages } from "./stage-core";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type StageMigrationReport = { projects: number; tasks: number; staged: number; leftUnstaged: number; byStage: Record<string, number> };

/**
 * Optional backfill: give existing project tasks that have no stage the stage their department suggests.
 * Nothing needs it (unstaged tasks keep working); it only makes the workflow view useful for older work.
 *
 * Safe: only touches tasks whose stage is still empty, marks what it sets with `stageSource: "MIGRATION"`
 * so `revertStageMigration` can undo exactly that, and running it twice changes nothing the second time.
 */
export async function migrateTaskStages(apply: boolean): Promise<StageMigrationReport> {
  const report: StageMigrationReport = { projects: 0, tasks: 0, staged: 0, leftUnstaged: 0, byStage: {} };
  const projectIds = await Task.find({ project: { $ne: null }, stage: null }).distinct("project");
  for (const projectId of projectIds) {
    const project: any = await Project.findById(projectId).select("stages").lean();
    if (!project) continue;
    report.projects++;
    const stages = await resolveStages(project);
    const tasks = await Task.find({ project: projectId, stage: null }).select("department").lean();
    const writes: any[] = [];
    for (const t of tasks) {
      report.tasks++;
      const stage = suggestStage(stages, t.department ? String(t.department) : null);
      if (!stage) { report.leftUnstaged++; continue; }
      report.staged++;
      report.byStage[stage] = (report.byStage[stage] ?? 0) + 1;
      // `stage: null` again in the filter: a task staged by someone meanwhile is left alone.
      writes.push({ updateOne: { filter: { _id: t._id, stage: null }, update: { $set: { stage, stageSource: "MIGRATION" } }, timestamps: false } });
    }
    if (apply && writes.length) await Task.bulkWrite(writes, { ordered: false });
  }
  return report;
}

/** Undoes `migrateTaskStages`: clears only stages it set, and only where nobody has changed them since. */
export async function revertStageMigration(apply: boolean): Promise<{ tasks: number }> {
  const filter = { stageSource: "MIGRATION" as const };
  const tasks = await Task.countDocuments(filter);
  if (apply && tasks) await Task.updateMany(filter, { $set: { stage: null, stageSource: null } }, { timestamps: false });
  return { tasks };
}
