/**
 * Workflow stages for Pychard 3D. Client-safe (no server imports).
 *
 * A stage is WHERE in the lifecycle a piece of work sits; a department is WHO does it. They are separate:
 * every task carries its own optional `stage`, several departments can work in one stage, and one
 * department can work in several. A department only *suggests* a stage when a task is created.
 *
 * Projects that never configured stages use DEFAULT_STAGES. Tasks without a stage keep working and show
 * as "Unstaged". The terminal stage (Completed) takes no tasks: it is reached when the project closes.
 */

export type StageConfig = {
  /** Stable id. Never changes on rename, so tasks keep pointing at the right stage. */
  key: string;
  name: string;
  enabled: boolean;
  /** Departments whose new tasks are suggested into this stage. A suggestion only. */
  departments: string[];
  terminal: boolean;
};

export const MAX_STAGES = 16;
export const MAX_STAGE_NAME = 40;
export const TERMINAL_STAGE_KEY = "COMPLETED";

export const DEFAULT_STAGE_DEFS = [
  { key: "IDEATION", name: "Ideation" },
  { key: "PLANNING", name: "Planning" },
  { key: "DESIGN", name: "UI/UX Design" },
  { key: "DEVELOPMENT", name: "Development" },
  { key: "TESTING", name: "Testing / QA" },
  { key: "REVIEW", name: "Review" },
  { key: "DEPLOYMENT", name: "Deployment" },
  { key: TERMINAL_STAGE_KEY, name: "Completed" },
] as const;

/** First match wins. Only used to pre-fill suggestions; every project can change them. */
const DEPARTMENT_HINTS: [RegExp, string][] = [
  [/\bqa\b|quality|test/i, "TESTING"],
  [/devops|infrastructure|deploy|\bit\b/i, "DEPLOYMENT"],
  [/design|graphic|\bui\b|\bux\b/i, "DESIGN"],
  [/strategy|management|planning|sales|business/i, "PLANNING"],
  [/develop|software|web|engineer|video|production|editing|marketing|social|content|seo|\bads?\b|performance/i, "DEVELOPMENT"],
];

export function hintedStageKey(departmentName: string): string | null {
  return DEPARTMENT_HINTS.find(([rx]) => rx.test(departmentName))?.[1] ?? null;
}

/** The default stage list, with department suggestions worked out from department names. */
export function defaultStages(departments: { id: string; name: string }[]): StageConfig[] {
  return DEFAULT_STAGE_DEFS.map((d) => ({
    key: d.key,
    name: d.name,
    enabled: true,
    terminal: d.key === TERMINAL_STAGE_KEY,
    departments: d.key === TERMINAL_STAGE_KEY ? [] : departments.filter((x) => hintedStageKey(x.name) === d.key).map((x) => x.id),
  }));
}

/** Stages a task may be placed in. */
export const assignableStages = (stages: StageConfig[]) => stages.filter((s) => s.enabled && !s.terminal);

/** The suggested stage for a new task in this department, or null when no stage lists it. */
export function suggestStage(stages: StageConfig[], departmentId: string | null | undefined): string | null {
  if (!departmentId) return null;
  return assignableStages(stages).find((s) => s.departments.includes(departmentId))?.key ?? null;
}

/** "Stage name" for a key, or null when it isn't (or is no longer) an enabled stage. */
export const stageName = (stages: StageConfig[], key: string | null | undefined) =>
  (key && stages.find((s) => s.key === key && s.enabled)?.name) || null;
