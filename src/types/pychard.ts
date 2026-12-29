import type { ProjectStatus, TaskPriority, TaskStatus } from "@/lib/constants";
import type { StageConfig } from "@/lib/stages";
import type { UserRef } from "./dto";

/** Progress as defined in services/progress.service.ts, plus open tasks with a reported blocker. */
export type PychardProgress = {
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
  cancelled: number;
  overdue: number;
  blocked: number;
  percent: number;
};

export type PychardCan = {
  view3d: boolean;
  allDepartments: boolean;
  contributions: boolean;
  workload: boolean;
  financials: boolean;
  activity: boolean;
  reports: boolean;
  manageStages: boolean;
};

export type ProjectHealth = "DONE" | "DELAYED" | "AT_RISK" | "ON_TRACK" | "NOT_STARTED" | "CANCELLED";

export type PychardProjectRow = {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  manager: UserRef | null;
  startDate: string | null;
  endDate: string | null;
  progress: PychardProgress;
  health: ProjectHealth;
  /** Plain-language reasons behind `health`, so the label is never a black box. */
  reasons: string[];
  /** Only with the financials permission; null otherwise. */
  budget: number | null;
  currency: string;
};

export type PychardDepartmentRow = {
  id: string;
  name: string;
  color: string;
  progress: PychardProgress;
  completedInRange: number;
  people: number;
};

export type PychardDeadline = {
  kind: "TASK" | "MILESTONE" | "PROJECT";
  id: string;
  title: string;
  project: { id: string; code: string; name: string } | null;
  due: string;
  /** Task owner, when there is one. */
  owner: UserRef | null;
};

export type PychardOverviewDTO = {
  range: { from: string; to: string };
  totals: { projects: number; active: number; completed: number; delayed: number; atRisk: number };
  progress: PychardProgress;
  projects: PychardProjectRow[];
  departments: PychardDepartmentRow[];
  deadlines: PychardDeadline[];
  /** Filter choices, already limited to what the viewer may see. */
  filters: { projects: { id: string; code: string; name: string }[]; departments: { id: string; name: string }[] };
  can: PychardCan;
};

export type StageStatus = "COMPLETED" | "ACTIVE" | "BLOCKED" | "PENDING";

export type PychardStage = {
  key: string;
  name: string;
  order: number;
  terminal: boolean;
  status: StageStatus;
  progress: PychardProgress;
  departments: { id: string; name: string; color: string }[];
  people: UserRef[];
  /** Latest due date among the stage's open tasks (or all tasks once done). */
  expectedCompletion: string | null;
};

/** What a person is doing in a department right now, worked out from their tasks in this project. */
export type WorkerStatus = "WORKING" | "BLOCKED" | "WAITING" | "DONE";

export type PychardWorker = {
  user: UserRef;
  status: WorkerStatus;
  open: number;
  completed: number;
  /** Title of the task they're on; only for departments the viewer may see in detail. */
  current: string | null;
  /** Their open tasks in this department that are past their due date. */
  overdue: number;
  /** Earliest due date among their open tasks. */
  nextDue: string | null;
  /** Time they logged on this department's tasks (timer + manual entries + a running session). Null when the viewer may not see individual hours. */
  loggedSeconds: number | null;
  /** Their timer is running on one of these tasks right now. */
  timerRunning: boolean;
  /** The viewer may open this person's Pychard contribution page (themselves, or with the permission and their department in scope). */
  canOpen: boolean;
};

/** Why something in a department is waiting. Task kinds list tasks; department kinds describe the request itself. */
export type PychardPendingKind =
  | "BLOCKED" | "OVERDUE" | "CHANGES_REQUESTED" | "IN_REVIEW" | "WORK_APPROVAL" | "UNASSIGNED" | "ON_HOLD" | "NOT_STARTED"
  | "DEPT_REVIEW" | "DEPT_UNASSIGNED" | "PLAN_DRAFT" | "PLAN_APPROVAL" | "DELIVERABLES";

export type PychardPendingItem = {
  id: string;
  taskNumber: string;
  title: string;
  owner: string | null;
  due: string | null;
  /** Blocker reason, when there is one. */
  note: string | null;
};

export type PychardPending = {
  kind: PychardPendingKind;
  label: string;
  /** Short explanation for department-level items. */
  hint: string | null;
  count: number;
  /** The tasks behind the count (up to 8, soonest due first); empty when the viewer may not see this department in detail. */
  items: PychardPendingItem[];
};

/** Everything about one department's part of a project, for the department card. */
export type PychardDeptDetail = {
  /** Project-level Department Head, else the department's own head. */
  head: UserRef | null;
  /** The department request on this project (Sales → Project Manager → Department Head), when there is one. */
  request: { review: "PENDING" | "APPROVED" | "REJECTED"; assigned: boolean; plan: "DRAFT" | "PENDING_PM_APPROVAL" | "APPROVED" | null } | null;
  dates: {
    /** Planned start/end: from the assignment, else the approved work plan, else the department's tasks. */
    plannedStart: string | null;
    plannedEnd: string | null;
    plannedFrom: "ASSIGNMENT" | "PLAN" | "TASKS" | null;
    /** First and latest time anyone logged work here. */
    firstWork: string | null;
    lastWork: string | null;
    /** When the last task was completed, only once nothing is left open. */
    completedOn: string | null;
    /** Latest due date among open tasks: when the remaining work is expected to finish. */
    expectedEnd: string | null;
    /** The next open task due. Title only with detail. */
    nextDue: { due: string; title: string | null; taskNumber: string | null } | null;
    lastActivity: string | null;
  };
  time: {
    /** All time logged on the department's tasks, including a session running now. */
    loggedSeconds: number;
    /** Part of `loggedSeconds` from people no longer on those tasks (reassigned). */
    formerSeconds: number;
    /** People with a timer running here now. */
    runningNow: number;
    /** Sum of estimates over tasks that have one (cancelled excluded); null when no task has an estimate. */
    estimatedHours: number | null;
    /** Estimates still open (not completed). */
    remainingEstimateHours: number | null;
    tasksWithEstimate: number;
    tasksCounted: number;
  };
  /** Task count per status, cancelled included. */
  byStatus: Record<TaskStatus, number>;
  completedLast7Days: number;
  checklist: { total: number; done: number };
  /** Work plan deliverables and how many of their tasks are completed. Null when the plan has none. */
  deliverables: { total: number; withTask: number; done: number } | null;
  /** Only with the financials permission. */
  quotation: { amount: number; currency: string } | null;
  pending: PychardPending[];
  /** The viewer may see task titles here. */
  detail: boolean;
};

/** One department's share of a project: its own progress and the people who have tasks in it. */
export type PychardProjectDepartment = {
  id: string;
  name: string;
  color: string;
  progress: PychardProgress;
  workers: PychardWorker[];
  info: PychardDeptDetail;
};

export type PychardWorkspaceDTO = {
  project: PychardProjectRow & { description: string; priority: TaskPriority; departments: { id: string; name: string; color: string }[]; memberCount: number };
  stages: PychardStage[];
  departments: PychardProjectDepartment[];
  /** Tasks with no stage, or in a stage that has been disabled. They still count in project progress. */
  unstaged: PychardProgress;
  stageConfig: StageConfig[];
  milestones: { id: string; title: string; dueDate: string | null; status: string; taskCount: number; completedTaskCount: number }[];
  can: PychardCan & { manageThisProject: boolean };
};

export type PychardStageTask = {
  id: string;
  taskNumber: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  owner: UserRef | null;
  department: { id: string; name: string; color: string } | null;
  dueDate: string | null;
  isOverdue: boolean;
  isBlocked: boolean;
};

export type ImpactRoot = {
  task: { id: string; taskNumber: string; title: string; dueDate: string | null; owner: UserRef | null };
  reason: "OVERDUE" | "BLOCKED";
  /** Whole days past the due date; null for a blocked task with no due date. */
  daysLate: number | null;
  affectedTasks: { id: string; taskNumber: string; title: string; dueDate: string | null; depth: number }[];
  affectedMilestones: { id: string; title: string; dueDate: string | null }[];
  /** True when an affected task is due after the project deadline once the delay is added. */
  threatensDeadline: boolean;
};

export type PychardImpactDTO = { projectEndDate: string | null; roots: ImpactRoot[] };

export type PychardActivityItem = {
  id: string;
  source: "TASK" | "PROJECT";
  action: string;
  description: string;
  actor: UserRef | null;
  project: { id: string; code: string; name: string } | null;
  department: { id: string; name: string } | null;
  entity: { type: "Task" | "Project"; id: string; label: string };
  createdAt: string;
};

export type PychardDepartmentDTO = {
  department: { id: string; name: string; color: string; head: UserRef | null };
  progress: PychardProgress;
  completedInRange: number;
  byProject: { id: string; code: string; name: string; progress: PychardProgress }[];
  weekly: { week: string; completed: number }[];
  deadlines: PychardDeadline[];
  /** Per-person figures need the contributions permission; without it the list is empty. */
  people: { user: UserRef & { designation: string }; open: number; overdue: number; completedInRange: number; onTime: number; withDueDate: number }[];
  range: { from: string; to: string };
  can: PychardCan;
};

export type PychardContributionDTO = {
  person: UserRef & { designation: string; department: { id: string; name: string } | null };
  range: { from: string; to: string };
  /** Counts only cover projects the viewer can see. */
  now: { open: number; inProgress: number; pending: number; overdue: number; blocked: number };
  completed: {
    total: number;
    /** Approved through review by someone else. */
    verified: number;
    /** Completed on tasks that did not require approval. */
    unreviewed: number;
    withDueDate: number;
    onTime: number;
    byPriority: Record<TaskPriority, number>;
    estimatedHours: number;
    /** Only tasks that have both an estimate and tracked time. */
    effort: { tasks: number; estimatedHours: number; actualHours: number };
  };
  quality: { changesRequested: number; reopened: number; blockersReported: number };
  collaborations: number;
  tickets: { completed: number; approved: number };
  weekly: { week: string; completed: number; hours: number }[];
  projects: { id: string; code: string; name: string; open: number; completed: number }[];
  activity: PychardActivityItem[];
};

export type LiveSignal = { projects: string[]; workload: boolean; at: string };

/** Time spent (timer sessions + hand-typed entries on tasks and tickets), in seconds. */
export type PychardTimeDTO = {
  range: { from: string; to: string };
  /** "range" = sessions that started in the date range; "all" = every session ever. */
  period: "range" | "all";
  totalSeconds: number;
  /** Timed sessions counted (a running timer counts as one). */
  entries: number;
  people: number;
  /** Timers running now; their time so far is included. */
  runningNow: number;
  byKind: { oneTime: number; monthly: number; quick: number; tickets: number };
  byProject: { id: string; code: string; name: string; client: string | null; seconds: number; people: number; items: number }[];
  byDepartment: { id: string | null; name: string; color: string; seconds: number; people: number }[];
  /** Everyone with the contributions permission; otherwise only the viewer (the rest is in `othersSeconds`). */
  byEmployee: { user: UserRef; department: string | null; seconds: number; projects: number }[];
  othersSeconds: number;
  seesEveryone: boolean;
  byClient: { id: string | null; name: string; seconds: number; projects: number }[];
  trend: { unit: "day" | "week" | "month"; points: { bucket: string; seconds: number }[] };
};
