/** One dated thing on the signed-in person's own calendar. */
export type AgendaItemDTO = {
  id: string;
  kind: "post" | "task" | "ticket";
  title: string;
  /** yyyy-MM-dd */
  date: string;
  /** HH:mm, posts only; "" when not set. */
  time: string;
  /** TSK-/TKT- number; "" for posts. */
  number: string;
  status: string;
  important: boolean;
  href: string;
  project: { id: string; name: string } | null;
};

/** A task or ticket on the signed-in person's plate, for "My work" on their profile. */
export type WorkItemDTO = {
  id: string;
  kind: "task" | "ticket";
  number: string;
  title: string;
  status: string;
  priority: string;
  /** yyyy-MM-dd, or null when no due date is set. */
  dueDate: string | null;
  /** ISO time it was finished, for done items. */
  completedAt: string | null;
  /** How the person is on it. */
  role: "Owner" | "Collaborator" | "Assignee";
  href: string;
  project: { id: string; name: string; closed: boolean } | null;
};

export type MyWorkDTO = {
  summary: {
    tasks: { pending: number; done: number; overdue: number };
    tickets: { pending: number; done: number; overdue: number };
  };
  /** Open work, overdue first, then by due date (undated last). */
  pending: WorkItemDTO[];
  /** Finished work, most recent first. */
  done: WorkItemDTO[];
};
