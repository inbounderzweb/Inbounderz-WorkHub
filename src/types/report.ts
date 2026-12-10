import type { Currency, ProjectStatus, TaskStatus } from "@/lib/constants";
import type { UserRef } from "./dto";

/**
 * Reports. Hours are always SECONDS in the data (rounded only for display), so totals add up exactly.
 * Money fields are present only for people with `report:financials`; otherwise they are null.
 */

export type ReportView = "summary" | "timesheet" | "projects" | "project" | "departments" | "people" | "estimates" | "delays";

export type ReportRange = { from: string; to: string; workingDays: number };

export type ReportOptionsDTO = {
  /** What this person's reports cover, in words. */
  scopeLabel: string;
  company: boolean;
  financials: boolean;
  /** Super Admin only. */
  canEditRates: boolean;
  currency: Currency;
  projects: { id: string; code: string; name: string; status: ProjectStatus }[];
  departments: { id: string; name: string; color: string }[];
  employees: { id: string; name: string; department: string | null }[];
  clients: { id: string; name: string }[];
};

export type ReportSummaryDTO = {
  range: ReportRange;
  currency: Currency;
  hours: {
    total: number; project: number; internal: number; manual: number; edited: number;
    entries: number; people: number; runningNow: number;
    /** Hours people reported in their daily updates for the same days (self-reported, for comparison). */
    reported: number;
  };
  tasks: { completed: number; completedWithDue: number; onTime: number; overdueNow: number; blockedNow: number; created: number };
  projects: { inScope: number; active: number; completedInRange: number; pastDeadline: number };
  money: { cost: number; unratedSeconds: number; budgetOfActive: number } | null;
  byWeek: { week: string; seconds: number; cost: number | null }[];
  byDepartment: { id: string; name: string; color: string; seconds: number }[];
  topProjects: { id: string; code: string; name: string; seconds: number }[];
  /** Plain-language things to check, e.g. "12 h logged by people without a cost rate". */
  warnings: string[];
};

export type TimeEntryRow = {
  id: string;
  source: "TASK" | "TICKET";
  itemId: string;
  number: string;
  title: string;
  project: { id: string; code: string; name: string } | null;
  department: { id: string; name: string } | null;
  user: UserRef | null;
  startedAt: string;
  endedAt: string | null;
  seconds: number;
  /** TIMER, MANUAL (typed in) or RUNNING (a session still open, counted up to now). */
  kind: "TIMER" | "MANUAL" | "RUNNING";
  edited: boolean;
  note: string;
  cost: number | null;
};

export type TimesheetDTO = {
  range: ReportRange;
  currency: Currency;
  items: TimeEntryRow[];
  total: number;
  page: number;
  pageSize: number;
  totals: { seconds: number; cost: number | null; unratedSeconds: number; manualSeconds: number; editedEntries: number };
  /** Hours per person per project for the whole filter (not just this page). */
  matrix: { user: UserRef; projects: { id: string | null; label: string; seconds: number }[]; seconds: number }[];
};

export type ProjectMoney = {
  budget: number | null;
  currency: Currency;
  /** Department estimates approved by the Project Manager (ProjectDepartment.quotation). */
  quotations: number | null;
  costToDate: number;
  costInRange: number;
  /** Budget minus labour cost to date; null without a budget or when the budget is in another currency. */
  margin: number | null;
  marginPct: number | null;
  /** Labour cost to date as a share of the budget. */
  burnPct: number | null;
  /** Hours by people with no cost rate on that day: not in the cost. While any exist, the cost is incomplete. */
  unratedSeconds: number;
  /** Every hour is priced. Margin and budget-used are only shown when this is true. */
  costComplete: boolean;
};

export type ProjectReportRow = {
  id: string;
  code: string;
  name: string;
  client: string;
  manager: UserRef | null;
  status: ProjectStatus;
  /** Seen only through the viewer's departments: figures cover those departments, and money is hidden. */
  partial: boolean;
  startDate: string | null;
  endDate: string | null;
  firstWork: string | null;
  completedOn: string | null;
  /** Positive = late: closed after the deadline, or still open past it. */
  daysLate: number | null;
  departments: number;
  people: number;
  tasks: { total: number; completed: number; open: number; overdue: number; blocked: number; cancelled: number; percent: number };
  estimatedHours: number | null;
  secondsToDate: number;
  secondsInRange: number;
  /** Logged to date vs the estimate of tasks that have one (positive = over). */
  effortVariancePct: number | null;
  money: ProjectMoney | null;
};

export type ProjectsReportDTO = { range: ReportRange; currency: Currency; rows: ProjectReportRow[]; totals: { secondsInRange: number; secondsToDate: number; cost: number | null; budget: number | null } };

export type BreakdownRow = {
  id: string | null;
  name: string;
  color?: string;
  secondsToDate: number;
  secondsInRange: number;
  estimatedHours: number | null;
  tasks: { total: number; completed: number; onTime: number; withDue: number; overdue: number };
  /** Null when money is hidden, or when some of these hours have no cost rate (see unratedSeconds). */
  cost: number | null;
  unratedSeconds: number;
  quotation?: number | null;
};

export type ProjectTaskRow = {
  id: string;
  number: string;
  title: string;
  department: string | null;
  owner: string | null;
  status: TaskStatus;
  milestone: string | null;
  estimatedHours: number | null;
  seconds: number;
  variancePct: number | null;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  daysLate: number | null;
  cost: number | null;
};

export type ProjectReportDTO = {
  range: ReportRange;
  currency: Currency;
  project: ProjectReportRow & { description: string };
  departments: BreakdownRow[];
  people: (BreakdownRow & { department: string | null })[];
  milestones: { id: string; title: string; status: string; dueDate: string | null; completedAt: string | null; tasks: number; completed: number; seconds: number }[];
  tasks: ProjectTaskRow[];
  /** Tickets raised on this project, with their time. */
  tickets: { id: string; number: string; title: string; status: string; seconds: number }[];
};

export type DepartmentReportRow = {
  id: string;
  name: string;
  color: string;
  people: number;
  capacitySeconds: number;
  seconds: number;
  projectSeconds: number;
  utilisationPct: number | null;
  tasksCompleted: number;
  completedWithDue: number;
  onTime: number;
  overdueNow: number;
  estimatedOfCompleted: number | null;
  actualOfCompleted: number;
  cost: number | null;
  /** Hours in `cost`'s period with no cost rate: not in the cost. */
  unratedSeconds: number;
};

export type DepartmentsReportDTO = { range: ReportRange; currency: Currency; rows: DepartmentReportRow[] };

export type PersonReportRow = {
  user: UserRef;
  department: { id: string; name: string } | null;
  role: string;
  seconds: number;
  projectSeconds: number;
  internalSeconds: number;
  capacitySeconds: number;
  utilisationPct: number | null;
  daysLogged: number;
  /** From daily updates; null when they submitted none in the range. */
  reportedSeconds: number | null;
  tasksCompleted: number;
  completedWithDue: number;
  onTime: number;
  overdueNow: number;
  openTasks: number;
  avgSecondsPerTask: number | null;
  hourlyCost: number | null;
  cost: number | null;
  unratedSeconds: number;
};

export type PeopleReportDTO = { range: ReportRange; currency: Currency; rows: PersonReportRow[] };

export type EstimatesReportDTO = {
  range: ReportRange;
  summary: { completed: number; withEstimate: number; estimatedHours: number; actualSeconds: number; variancePct: number | null; accurate: number; over: number; under: number; noTime: number };
  byDepartment: { id: string | null; name: string; tasks: number; estimatedHours: number; actualSeconds: number; variancePct: number | null }[];
  rows: { id: string; number: string; title: string; project: string | null; department: string | null; owner: string | null; estimatedHours: number; seconds: number; variancePct: number | null; completedAt: string }[];
};

export type DelaysReportDTO = {
  tasks: { id: string; number: string; title: string; project: string | null; department: string | null; owner: string | null; status: TaskStatus; dueDate: string | null; daysLate: number | null; blocked: boolean; reason: string; seconds: number }[];
  projects: { id: string; code: string; name: string; manager: string | null; endDate: string | null; daysLate: number; percent: number; open: number }[];
};

export type CostRateRow = {
  user: UserRef & { employeeId: string };
  department: string | null;
  current: { id: string; hourlyCost: number; currency: Currency; effectiveFrom: string } | null;
  history: { id: string; hourlyCost: number; currency: Currency; effectiveFrom: string; note: string; createdBy: string | null; createdAt: string }[];
};

export type CostRatesDTO = { currency: Currency; canEdit: boolean; rows: CostRateRow[] };
