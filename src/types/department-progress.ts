import type { TaskStatus } from "@/lib/constants";
import type { UserRef } from "./dto";

/** One department's progress on a project, for the project page. */
export type DepartmentProgress = {
  id: string;
  name: string;
  color: string;
  head: string | null;
  state: "NOT_STARTED" | "IN_PROGRESS" | "NEEDS_ATTENTION" | "COMPLETED" | "NO_TASKS";
  counts: { total: number; completed: number; inProgress: number; inReview: number; notStarted: number; onHold: number; overdue: number; blocked: number };
  percent: number;
  checklist: { done: number; total: number };
  loggedSeconds: number;
  openTickets: number;
  tasks: { id: string; number: string; title: string; status: TaskStatus; owner: UserRef | null; dueDate: string | null; overdue: boolean; blockedReason: string | null; checklist: { done: number; total: number }; loggedSeconds: number }[];
  /** Latest activity on this department's tasks, newest first. */
  updates: { id: string; at: string; by: string; message: string; taskId: string; taskNumber: string }[];
};
