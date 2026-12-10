import "server-only";
import { unprocessable } from "@/lib/api";
import { assignableStages, defaultStages, stageName, suggestStage, type StageConfig } from "@/lib/stages";
import { Department, Project } from "@/models";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A project's workflow stages. Projects that never configured stages get the defaults, with department
 * suggestions worked out from department names, so nothing has to be migrated for this to work.
 */
export async function resolveStages(project: { stages?: any[] | null }): Promise<StageConfig[]> {
  if (project.stages?.length) {
    return project.stages.map((s: any) => ({
      key: s.key,
      name: s.name,
      enabled: s.enabled !== false,
      terminal: !!s.terminal,
      departments: (s.departments ?? []).map(String),
    }));
  }
  const departments = await Department.find().select("name").lean();
  return defaultStages(departments.map((d) => ({ id: String(d._id), name: d.name })));
}

export async function stagesOfProject(projectId: unknown): Promise<StageConfig[]> {
  const project = await Project.findById(projectId).select("stages").lean();
  return project ? resolveStages(project) : [];
}

/**
 * The stage a task is saved with. An explicit choice must be an enabled, non-terminal stage of the project.
 * No choice → the department's suggestion (null when none). `undefined` keeps the field untouched.
 */
export async function stageForTask(
  projectId: unknown,
  departmentId: string | null,
  chosen: string | null | undefined
): Promise<{ stage: string | null; stageSource: "SUGGESTED" | "MANUAL" | null }> {
  const stages = await stagesOfProject(projectId);
  if (chosen) {
    if (!assignableStages(stages).some((s) => s.key === chosen)) {
      throw unprocessable("Choose one of this project's active stages", { stage: "Not an active stage of this project" });
    }
    return { stage: chosen, stageSource: "MANUAL" };
  }
  if (chosen === null) return { stage: null, stageSource: null };
  const suggested = suggestStage(stages, departmentId);
  return { stage: suggested, stageSource: suggested ? "SUGGESTED" : null };
}

export { stageName };
