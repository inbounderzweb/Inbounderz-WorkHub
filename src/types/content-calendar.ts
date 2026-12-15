import type { ContentPlatform, ContentStatus, ReminderKind } from "@/lib/content-calendar";
import type { TaskStatus, TicketStatus } from "@/lib/constants";
import type { UserRef } from "./dto";

export type ContentItemDTO = {
  id: string;
  title: string;
  notes: string;
  platforms: ContentPlatform[];
  date: string;
  time: string;
  people: UserRef[];
  remindDaysBefore: number;
  status: ContentStatus;
  important: boolean;
  createdBy: UserRef | null;
  /** The ticket raised to get this post made, if any. */
  ticket: { id: string; ticketNumber: string; status: TicketStatus; assignee: UserRef | null } | null;
  can: { edit: boolean; delete: boolean };
};

export type CalendarTaskDTO = { id: string; taskNumber: string; title: string; status: TaskStatus; date: string; owner: UserRef | null };

export type ProjectCalendarDTO = {
  items: ContentItemDTO[];
  /** Open posts whose day has passed, from any month. */
  missed: ContentItemDTO[];
  /** Project tasks the viewer can see, by due date. */
  tasks: CalendarTaskDTO[];
  /** Who can be mentioned. */
  people: { id: string; name: string; email: string; employeeId: string }[];
  can: { create: boolean };
};

export type MyPostDTO = ReminderDTO & { notes: string; createdBy: UserRef | null };

export type ReminderDTO = {
  id: string;
  important: boolean;
  title: string;
  date: string;
  time: string;
  kind: ReminderKind;
  platforms: ContentPlatform[];
  people: UserRef[];
  project: { id: string; name: string };
};
