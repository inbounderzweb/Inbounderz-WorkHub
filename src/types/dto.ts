import type { ModuleKey } from "@/lib/modules";
import type { MonthState, RecurringDurationType, RecurringProgress, RecurringStatus } from "@/lib/recurring";
import type {
  ApprovalMode,
  DeliverableStatus,
  MilestoneStatus,
  ProjectMemberRole,
  DepartmentStatus,
  NotificationType,
  ProjectStatus,
  ReviewStatus,
  RoleKey,
  TaskPriority,
  TaskStatus,
  TicketStatus,
  UserStatus,
  TicketRouting,
} from "@/lib/constants";

/** JSON shapes returned by the API. Dates are ISO strings. */

export type UserRef = { id: string; name: string; email: string; avatarUrl?: string; designation?: string };
export type DepartmentRef = { id: string; name: string; code: string; color: string };
export type RoleRef = { key: RoleKey; name: string };

export type EmployeeDTO = {
  id: string;
  name: string;
  email: string;
  phone: string;
  employeeId: string;
  designation: string;
  avatarUrl: string;
  role: RoleRef | null;
  department: DepartmentRef | null;
  reportingManager: UserRef | null;
  joiningDate: string | null;
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Lists only: why it counts on the sidebar badge (see Attention). */
  attention?: Attention;
};

export type EmployeeDetailDTO = EmployeeDTO & {
  directReports: (UserRef & { role: RoleRef | null; status: UserStatus })[];
  stats: {
    openTasks: number;
    inProgress: number;
    completedTasks: number;
    overdueTasks: number;
    projects: number;
  };
  recentTasks: TaskSummaryDTO[];
  /** What the viewer may do with this employee. */
  can: {
    edit: boolean;
    changeRole: boolean;
    changeStatus: boolean;
    resetPassword: boolean;
  };
};

export type EmployeeOptionDTO = {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  role: RoleKey | null;
  departmentId: string | null;
  status: UserStatus;
  /** Only with `withLoad=1`: this week's workload, as on the Workload page. */
  load?: { utilization: number; category: WorkloadCategory; activeItems: number; availableHours: number; overdue: number };
};

export type DepartmentDTO = {
  id: string;
  name: string;
  code: string;
  description: string;
  color: string;
  status: DepartmentStatus;
  jobRoles: string[];
  /** Modules visible to this department's employees (every module when never restricted). */
  modules: ModuleKey[];
  head: UserRef | null;
  teamLeaders: UserRef[];
  projectManagers: UserRef[];
  employeeCount: number;
  activeProjects: number;
  openTasks: number;
  createdAt: string;
  updatedAt: string;
  /** Lists only: why it counts on the sidebar badge (see Attention). */
  attention?: Attention;
};

export type DepartmentDetailDTO = DepartmentDTO & {
  stats: {
    employees: number;
    activeEmployees: number;
    activeProjects: number;
    openTasks: number;
    overdueTasks: number;
    inReview: number;
    completedTasks: number;
  };
  tasksByStatus: { status: TaskStatus; count: number }[];
  recentTasks: TaskSummaryDTO[];
  projects: { id: string; name: string; code: string; status: ProjectStatus; progress: number }[];
  can: {
    edit: boolean;
    assignHead: boolean;
    assignLeaders: boolean;
    manageMembers: boolean;
    delete: boolean;
  };
};

export type DepartmentOptionDTO = DepartmentRef & { status: DepartmentStatus; jobRoles?: string[] };

export type TaskSummaryDTO = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  owner: UserRef | null;
  project: { id: string; name: string; code: string } | null;
  isOverdue: boolean;
};

export type NotificationDTO = {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  /** Needs the recipient to act, as opposed to informational. */
  actionable: boolean;
  isRead: boolean;
  createdAt: string;
  actor: UserRef | null;
};

export type ActivityDTO = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  actor: UserRef | null;
  createdAt: string;
};

export type Paginated<T> = {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type SearchResultDTO = {
  employees: { id: string; name: string; email: string; employeeId: string; department: string | null }[];
  departments: { id: string; name: string; code: string; color: string }[];
  projects: { id: string; name: string; code: string; status: ProjectStatus }[];
  tasks: { id: string; taskNumber: string; title: string; status: TaskStatus }[];
};

/* ------------------------------------------------------------------ */
/* Projects & tasks                                                    */
/* ------------------------------------------------------------------ */

export type ProgressDTO = {
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
  cancelled: number;
  overdue: number;
  percent: number;
};

/**
 * Why a row counts on its sidebar badge and hasn't been opened since (lists only; absent otherwise):
 * NEW added by someone else · ASSIGNED given to you, not started · CHANGES_REQUESTED sent back to you ·
 * TO_REVIEW waiting for your review · HANDOVER waiting for you to accept · HANDOVER_REJECTED your handover came back ·
 * WORK_PLAN a department work plan to write or review.
 */
export type Attention = "NEW" | "ASSIGNED" | "CHANGES_REQUESTED" | "TO_REVIEW" | "HANDOVER" | "HANDOVER_REJECTED" | "WORK_PLAN";

export type ProjectDTO = {
  id: string;
  code: string;
  name: string;
  client: string;
  description: string;
  status: ProjectStatus;
  priority: TaskPriority;
  manager: UserRef | null;
  departments: DepartmentRef[];
  startDate: string | null;
  endDate: string | null;
  budget: number | null;
  approvalMode: ApprovalMode;
  isArchived: boolean;
  memberCount: number;
  progress: ProgressDTO;
  createdAt: string;
  updatedAt: string;
  /**
   * Projects list only: why this project counts on the Projects badge and hasn't been opened since. NEW = added by
   * someone else; HANDOVER = waiting for you to accept; HANDOVER_REJECTED = your handover came back; WORK_PLAN = a
   * department work plan to write or review. Absent otherwise.
   */
  attention?: Attention;
};

export type ProjectMemberDTO = {
  id: string;
  user: UserRef & { status: UserStatus; employeeId: string };
  department: DepartmentRef | null;
  projectRole: ProjectMemberRole;
  allocationPercent: number;
  isActive: boolean;
  joinedAt: string;
  leftAt: string | null;
  openTasks: number;
};

export type MilestoneDTO = {
  id: string;
  title: string;
  description: string;
  dueDate: string | null;
  status: MilestoneStatus;
  completedAt: string | null;
  taskCount: number;
  completedTaskCount: number;
};

export type AttachmentDTO = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  url: string;
  uploadedBy: UserRef | null;
  createdAt: string;
  canDelete: boolean;
};

export type ProjectDetailDTO = ProjectDTO & {
  notes: string;
  currency: import("@/lib/constants").Currency;
  /** The client this project is for, when it is linked to a Client record. */
  clientRef: { id: string; clientCode: string; name: string } | null;
  /** Null for projects that did not come through a Sales handover. */
  handover: HandoverDTO | null;
  /** Services confirmed for this project (from approved client requirements). */
  services: ProjectServiceDTO[];
  /** Departments the Sales team asked for, each with its own verdict, assignment and task. */
  departmentRequests: ProjectDepartmentDTO[];
  /** Important instructions from the Project Manager. A department's people see only their own. */
  departmentMessages: { department: { id: string; name: string; color: string }; message: string; by: UserRef | null; at: string | null }[];
  members: ProjectMemberDTO[];
  formerMembers: ProjectMemberDTO[];
  milestones: MilestoneDTO[];
  documents: AttachmentDTO[];
  timeline: { id: string; taskNumber: string; title: string; status: TaskStatus; startDate: string | null; dueDate: string | null; owner: string | null }[];
  can: { edit: boolean; manageTeam: boolean; archive: boolean; createTask: boolean; taskDepartments: string[] };
  /** Workflow stages (Pychard 3D), resolved to the defaults when the project never configured them. */
  stages: import("@/lib/stages").StageConfig[];
  /** Work left before closing. Null unless the viewer manages this project and it is still open. */
  closure: { openTasks: number; completedTasks: number; openTickets: number; completedTickets: number; ready: boolean } | null;
};

export type ProjectOptionDTO = {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  isArchived: boolean;
  departments: DepartmentRef[];
  approvalMode: ApprovalMode;
  /** Departments where the viewer may create tasks. */
  taskDepartments: string[];
  /** Whether the viewer can raise a task here (own department directly, other project departments as a request). */
  canRequestTasks: boolean;
  /** Project managers may add another active department while creating work. */
  canAddDepartments: boolean;
  /** The linked client record, when there is one (for client filters). */
  clientRef?: { id: string; name: string } | null;
};

export type TeamMemberOptionDTO = {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  designation: string;
  departmentId: string | null;
  projectRole: ProjectMemberRole;
};

export type TaskListItemDTO = {
  workApprovalStatus: import("@/lib/constants").WorkApprovalStatus;
  /** Set when this task is one month of a recurring service; null for one-time tasks. */
  recurring: { serviceId: string; period: string; label: string } | null;
  /** Set on tasks raised from the Quick work form, with the service's name. */
  quickWork: { service: string | null } | null;
  id: string;
  taskNumber: string;
  /** Workflow stage key (Pychard 3D); null when unstaged. */
  stage: string | null;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  project: { id: string; name: string; code: string } | null;
  department: DepartmentRef | null;
  owner: UserRef | null;
  assignedBy: UserRef | null;
  startDate: string | null;
  dueDate: string | null;
  isOverdue: boolean;
  isBlocked: boolean;
  parentTask: { id: string; taskNumber: string; title: string } | null;
  subtaskCount: number;
  checklist: { total: number; done: number };
  approvalRequired: boolean;
  allowedStatuses: TaskStatus[];
  canReassign: boolean;
  /** Compact timer state for list rows. */
  liveTimer: { running: boolean; startedAt: string | null; totalSeconds: number; serverNow: string; canTrack: boolean; pauseNote: string };
  updatedAt: string;
  /** Lists only: why it counts on the sidebar badge (see Attention). */
  attention?: Attention;
};

export type TaskRefDTO = { id: string; taskNumber: string; title: string; status: TaskStatus };

export type TaskCommentDTO = {
  id: string;
  body: string;
  kind: "COMMENT" | "REVIEW" | "BLOCKER";
  author: UserRef | null;
  createdAt: string;
  attachments: AttachmentDTO[];
};

export type TaskActivityDTO = {
  id: string;
  action: string;
  message: string;
  from: unknown;
  to: unknown;
  actor: UserRef | null;
  createdAt: string;
};

export type TaskTimeLogDTO = {
  id: string;
  user: UserRef | null;
  startedAt: string;
  endedAt: string;
  seconds: number;
  pauseReason: string;
  endKind: "PAUSED" | "AUTO";
  /** Whether the viewer may correct this entry's times. */
  canEdit: boolean;
  /** Added by hand; `by` is who typed it in. */
  added: { by: UserRef | null } | null;
  edited: { by: UserRef | null; at: string; reason: string; originalSeconds: number } | null;
};

export type TaskTimerDTO = {
  running: boolean;
  startedAt: string | null;
  by: UserRef | null;
  /** Seconds in closed sessions (excludes the running one). */
  totalSeconds: number;
  /** Server clock at response time, so the client can correct for clock skew. */
  serverNow: string;
  log: TaskTimeLogDTO[];
  /** Whether the viewer may add time by hand. */
  canAdd: boolean;
};

export type TaskDetailDTO = TaskListItemDTO & {
  /** Name of the task's stage in its project; null when unstaged or the stage is disabled. */
  stageName: string | null;
  workApproval: {
    requestedBy: UserRef | null;
    requestedAt: string | null;
    reviewedBy: UserRef | null;
    reviewedAt: string | null;
    comment: string;
  };
  description: string;
  collaborators: UserRef[];
  createdBy: UserRef | null;
  milestone: { id: string; title: string } | null;
  estimatedHours: number | null;
  actualHours: number | null;
  completedAt: string | null;
  approvalMode: ApprovalMode;
  submittedAt: string | null;
  approvedBy: UserRef | null;
  approvedAt: string | null;
  blocker: { isBlocked: boolean; reason: string; reportedBy: UserRef | null; reportedAt: string | null };
  timer: TaskTimerDTO;
  checklistItems: { id: string; text: string; done: boolean; doneBy: UserRef | null; doneAt: string | null }[];
  dependencies: TaskRefDTO[];
  dependents: TaskRefDTO[];
  subtasks: (TaskRefDTO & { owner: UserRef | null; dueDate: string | null })[];
  unresolvedDependencies: number;
  openSubtasks: number;
  attachments: AttachmentDTO[];
  comments: TaskCommentDTO[];
  activity: TaskActivityDTO[];
  can: {
    edit: boolean;
    reassign: boolean;
    requestWorkApproval: boolean;
    reviewWorkRequest: boolean;
    review: boolean;
    comment: boolean;
    updateChecklist: boolean;
    upload: boolean;
    reportBlocker: boolean;
    logHours: boolean;
    trackTime: boolean;
    addSubtask: boolean;
  };
};

/* ------------------------------------------------------------------ */
/* Tickets                                                             */
/* ------------------------------------------------------------------ */

export type TicketDTO = {
  projectManager: UserRef | null;
  routing: TicketRouting | null;
  /** Project and task this ticket belongs to, when the requester linked one. */
  project: { id: string; code: string; name: string } | null;
  task: { id: string; taskNumber: string; title: string; autoCreated: boolean } | null;
  id: string;
  ticketNumber: string;
  title: string;
  category: string;
  priority: TaskPriority;
  status: TicketStatus;
  requestingDepartment: DepartmentRef | null;
  targetDepartment: DepartmentRef | null;
  /** Reviewer chosen by the Project Manager; null on legacy tickets (the requester reviews). */
  assignedReviewer: UserRef | null;
  /** Extra reviewers; every one of them plus the main reviewer must approve before the ticket closes. */
  coReviewers: UserRef[];
  /** User ids that approved in the current round. */
  reviewApprovals: string[];
  reviewStatus: ReviewStatus;
  /** Other departments involved in this ticket. */
  additionalDepartments: DepartmentRef[];
  createdBy: UserRef | null;
  assignee: UserRef | null;
  /** 1-based place in the assignee's manager-defined queue; null when the ticket isn't in an open queue. */
  queuePosition: number | null;
  queueSize: number;
  /** Whether the viewer may move this ticket within the assignee's queue. */
  canReorder: boolean;
  dueDate: string | null;
  expectedCompletion: string | null;
  isOverdue: boolean;
  /** Item counts across all deliverables; null when the ticket has none (older tickets). */
  deliverableSummary: DeliverableSummaryDTO | null;
  createdAt: string;
  /** For the viewer: someone else's ticket they have never opened. */
  isNew?: boolean;
  /** For the viewer: changed since they last opened it. */
  updatedSinceSeen?: boolean;
  updatedAt: string;
};

export type DeliverableDTO = {
  id: string;
  type: string;
  quantity: number;
  specifications: string;
  completedQuantity: number;
  verifiedQuantity: number;
  status: DeliverableStatus;
};

export type DeliverableSummaryDTO = { count: number; requested: number; completed: number; verified: number; percent: number };

export type TicketActivityDTO = {
  id: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  from: string | null;
  to: string | null;
  message: string;
  actor: UserRef | null;
  createdAt: string;
};

export type TicketDetailDTO = TicketDTO & {
  description: string;
  referenceLinks: string[];
  /** Hidden from the assignee and everyone outside the requester / triage side. */
  suggestedEmployee: UserRef | null;
  approvedBy: UserRef | null;
  approvedAt: string | null;
  assignedBy: UserRef | null;
  assignedAt: string | null;
  estimatedHours: number | null;
  decisionReason: string;
  clarificationRequest: string;
  submissionNote: string;
  startedAt: string | null;
  submittedAt: string | null;
  completedAt: string | null;
  attachments: AttachmentDTO[];
  deliverables: DeliverableDTO[];
  activity: TicketActivityDTO[];
  /** Who the submitted work goes to. `legacy` = no reviewer assigned, so the requester reviews. */
  reviewRoutedTo: { user: UserRef | null; legacy: boolean };
  reviewComments: { id: string; author: UserRef | null; decision: "APPROVED" | "CHANGES_REQUESTED"; comment: string; createdAt: string }[];
  reviewHistory: { id: string; previousReviewer: UserRef | null; newReviewer: UserRef | null; changedBy: UserRef | null; reason: string; createdAt: string }[];
  reviewDecidedBy: UserRef | null;
  reviewDecidedAt: string | null;
  timer: TaskTimerDTO;
  can: {
    edit: boolean;
    setReviewer: boolean;
    changeProjectManager: boolean;
    submit: boolean;
    triage: boolean;
    approve: boolean;
    assign: boolean;
    reassign: boolean;
    setDates: boolean;
    setPriority: boolean;
    respond: boolean;
    start: boolean;
    hold: boolean;
    resume: boolean;
    submitWork: boolean;
    trackTime: boolean;
    recordProgress: boolean;
    changeDeliverables: boolean;
    review: boolean;
    cancel: boolean;
    escalate: boolean;
    comment: boolean;
    upload: boolean;
  };
};

export type WorkloadRowDTO = {
  id: string;
  name: string;
  email: string;
  avatarUrl: string;
  designation: string;
  employeeId: string;
  activeItems: number;
  /** Breakdown of activeItems. */
  ticketItems: number;
  taskItems: number;
  /** Items still waiting to be started. */
  pendingItems: number;
  openHours: number;
  category: WorkloadCategory;
  /** Active items with no estimate (counted at the configured fallback hours). */
  unestimatedItems: number;
  capacityHours: number;
  overdue: number;
  nextDue: string | null;
  loadPercent: number;
  availability: "AVAILABLE" | "LIMITED" | "FULL";
  suggested: boolean;
};

export type TicketSummaryDTO = {
  raised: { total: number; draft: number; pending: number; clarification: number; inProgress: number; review: number; completed: number; closed: number };
  assigned: { total: number; pending: number; inProgress: number; onHold: number; review: number; completed: number; closed: number };
  queue: { pendingApproval: number; underReview: number; clarification: number; unassigned: number; overdue: number } | null;
  department: { open: number; overdue: number } | null;
};

/** One employee in a manager's team workload overview. */
export type TeamWorkloadDTO = WorkloadRowDTO & { department: string };

/* ---------------- Workload analytics ---------------- */

export type WorkloadCategory = "NONE" | "LOW" | "MODERATE" | "HIGH" | "OVERLOADED";
export type WorkloadPeriod = "week" | "month";

export type WorkloadSettingsDTO = {
  hoursPerDay: number;
  daysPerWeek: number;
  moderateFrom: number;
  highFrom: number;
  overloadedAbove: number;
  onHoldWeight: number;
  reviewWeight: number;
  fallbackHours: number;
};

export type EmployeeWorkloadDTO = {
  id: string;
  name: string;
  email: string;
  avatarUrl: string;
  employeeId: string;
  designation: string;
  department: { id: string; name: string; color: string } | null;
  activeItems: number;
  ticketItems: number;
  taskItems: number;
  pending: number;
  inProgress: number;
  onHold: number;
  review: number;
  overdue: number;
  /** Hours counted against capacity (on-hold / review weighted per settings). */
  workloadHours: number;
  unestimatedItems: number;
  capacityHours: number;
  availableHours: number;
  utilization: number;
  /** True when some active items had no estimate and were counted at the fallback hours. */
  estimated: boolean;
  category: WorkloadCategory;
  nextDue: string | null;
};

export type WorkloadDepartmentDTO = {
  id: string;
  name: string;
  employees: number;
  none: number;
  occupied: number;
  overloaded: number;
  avgUtilization: number;
  counts: Record<WorkloadCategory, number>;
};

export type WorkloadTrendPointDTO = { label: string; active: number; assigned: number; completed: number; overdue: number };

export type WorkloadOverviewDTO = {
  period: WorkloadPeriod;
  capacityHours: number;
  settings: WorkloadSettingsDTO;
  canConfigure: boolean;
  total: number;
  counts: Record<WorkloadCategory, number>;
  /** Same counts one period ago, rebuilt from assignment history (status weights can't be replayed). Null when there is nobody to compare. */
  previous: Record<WorkloadCategory, number> | null;
  previousTotal: number;
  departments: WorkloadDepartmentDTO[];
  trend: WorkloadTrendPointDTO[];
  filters: { departments: { id: string; name: string }[]; projects: { id: string; name: string }[] };
};

export type WorkloadEmployeesDTO = Paginated<EmployeeWorkloadDTO> & { chart: EmployeeWorkloadDTO[] };

export type WorkloadItemDTO = {
  type: "TICKET" | "TASK";
  id: string;
  number: string;
  title: string;
  priority: TaskPriority;
  status: string;
  estimatedHours: number | null;
  /** Hours this item currently counts against capacity. */
  countedHours: number;
  share: number;
  dueDate: string | null;
  overdue: boolean;
  project: string | null;
  link: string;
};

export type WorkloadDetailDTO = {
  employee: EmployeeWorkloadDTO;
  items: WorkloadItemDTO[];
  priorities: Record<TaskPriority, number>;
  upcoming: WorkloadItemDTO[];
  completedLast30Days: number;
};

/** One row of the review queue. `canReview` is true only for the assigned reviewer and administrators. */
export type ReviewQueueRowDTO = {
  id: string;
  ticketNumber: string;
  title: string;
  targetDepartment: DepartmentRef | null;
  status: TicketStatus;
  reviewStatus: ReviewStatus;
  assignee: UserRef | null;
  assignedReviewer: UserRef | null;
  /** True when no reviewer is assigned and the requester reviews (legacy ticket). */
  legacyReviewer: boolean;
  reviewerName: string | null;
  submittedAt: string | null;
  isOverdue: boolean;
  canReview: boolean;
  /** Lists only: why it counts on the sidebar badge (see Attention). */
  attention?: Attention;
};

/** A task in the Review queue: submitted for review, sent back, or approved. */
export type TaskReviewRowDTO = {
  id: string;
  taskNumber: string;
  title: string;
  project: { id: string; name: string } | null;
  department: DepartmentRef | null;
  owner: UserRef | null;
  status: TaskStatus;
  reviewStatus: ReviewStatus;
  /** Who the task's approval rule routes the review to, e.g. "Project Manager". */
  reviewerLabel: string;
  approvedBy: UserRef | null;
  submittedAt: string | null;
  isOverdue: boolean;
  canReview: boolean;
  /** Lists only: why it counts on the sidebar badge (see Attention). */
  attention?: Attention;
};

export type ReviewerOptionDTO = {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  avatarUrl: string;
  designation: string;
  department: string;
};

/* ------------------------------------------------------------------ */
/* Clients                                                             */
/* ------------------------------------------------------------------ */

export type AddressDTO = { line1: string; line2: string; city: string; state: string; postalCode: string; country: string };

/**
 * Fields marked "restricted" are only present when `viewLevel` is FULL. LIMITED and MINIMAL viewers
 * receive a record without them (the keys are absent, not blank), so they cannot even tell they exist.
 */
export type ClientDTO = {
  id: string;
  clientCode: string;
  name: string;
  status: import("@/lib/constants").ClientStatus;
  /** Why it is a draft (FULL viewers). */
  statusNote?: string;
  businessCategory: string;
  website: string;
  viewLevel: import("@/lib/constants").ClientViewLevel;
  /** Present for FULL and LIMITED. */
  contactPerson?: string;
  salesOwner?: UserRef | null;
  /** Project Manager asked to approve the onboarding. */
  projectManager?: UserRef | null;
  // Restricted (FULL only)
  email?: string;
  phone?: string;
  contactDesignation?: string;
  contactEmail?: string;
  contactPhone?: string;
  alternatePhone?: string;
  alternateContact?: { name: string; email: string; phone: string };
  businessAddress?: AddressDTO;
  billingSameAsBusiness?: boolean;
  billingAddress?: AddressDTO;
  gst?: { gstin: string; legalName: string; stateCode: string; stateName: string };
  defaultCurrency?: import("@/lib/constants").Currency;
  notes?: string;
  createdBy?: UserRef | null;
  updatedBy?: UserRef | null;
  createdAt?: string;
  updatedAt?: string;
  migratedFromProjects?: boolean;
  /** What the signed-in user may do with this client. */
  can?: { update: boolean; editRestricted: boolean; changeOwner: boolean; changeStatus: boolean; archive: boolean };
  projectCount?: number;
  /** Status of the client's most recent project, for the stage shown beside the client. */
  latestProjectStatus?: import("@/lib/constants").ProjectStatus | null;
  /** Lists only: why it counts on the sidebar badge (see Attention). */
  attention?: Attention;
};

export type ClientContactDTO = {
  id: string;
  name: string;
  designation: string;
  email: string;
  phone: string;
  notes: string;
  createdAt: string;
};

export type ClientHistoryDTO = {
  id: string;
  action: import("@/lib/constants").ClientHistoryAction;
  actor: UserRef | null;
  summary: string;
  reason: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  createdAt: string;
};

export type ClientProjectDTO = {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  manager: UserRef | null;
  startDate: string | null;
  endDate: string | null;
};

/** What a duplicate warning reveals about an existing client: enough to recognise it, no contact data. */
export type DuplicateMatchDTO = {
  id: string;
  clientCode: string;
  name: string;
  status: import("@/lib/constants").ClientStatus;
  salesOwner: UserRef | null;
  level: "BLOCK" | "CONTACT" | "NAME";
  matched: ("email" | "phone" | "name")[];
  score: number;
  /** Whether the viewer may open the existing record. */
  canOpen: boolean;
};

export type DuplicateReviewDTO = {
  id: string;
  clientA: { id: string; clientCode: string; name: string; status: import("@/lib/constants").ClientStatus } | null;
  clientB: { id: string; clientCode: string; name: string; status: import("@/lib/constants").ClientStatus } | null;
  source: import("@/lib/constants").DuplicateReviewSource;
  score: number;
  reasons: string[];
  status: import("@/lib/constants").DuplicateReviewStatus;
  resolutionNote: string;
  resolvedBy: UserRef | null;
  resolvedAt: string | null;
  createdAt: string;
};

/* ------------------------------------------------------------------ */
/* Service requirements and project handover                           */
/* ------------------------------------------------------------------ */

export type RequirementDTO = {
  id: string;
  clientId: string;
  serviceType: import("@/lib/constants").ServiceType;
  status: import("@/lib/constants").RequirementStatus;
  /** Validated per service type; see lib/clients/service-requirements.ts. */
  config: Record<string, unknown>;
  /** Fields added for this client only, on top of the service's own fields. */
  extraFields: import("@/lib/clients/custom-fields").CustomFieldDef[];
  summary: string;
  currency: import("@/lib/constants").Currency;
  proposedBudget: number | null;
  adSpend: number | null;
  agencyFee: number | null;
  createdBy: UserRef | null;
  updatedBy: UserRef | null;
  createdAt: string;
  updatedAt: string;
  /** The live project this requirement was converted into, if any. A linked requirement is locked. */
  linkedProject: { id: string; code: string; name: string; status: ProjectStatus } | null;
  can: { edit: boolean; remove: boolean };
};

export type ProjectServiceDTO = {
  id: string;
  requirementId: string;
  serviceType: import("@/lib/constants").ServiceType;
  confirmedScope: string;
  deliverables: { id: string; type: string; quantity: number; specifications: string; completedQuantity: number; verifiedQuantity: number }[];
  currency: import("@/lib/constants").Currency;
  /** Null for viewers without financial access, and for amounts that were never set. */
  approvedBudget: number | null;
  agencyFee: number | null;
  adSpend: number | null;
  estimatedHours: number | null;
  startDate: string | null;
  endDate: string | null;
  status: import("@/lib/constants").ProjectServiceStatus;
  /** What Sales had collected when the service was confirmed. */
  requirementSummary: string;
};

/** One department the Sales team asked for, with the Project Manager's verdict and (once assigned) its task. */
export type WorkPlanDeliverableDTO = {
  id: string;
  type: string;
  quantity: number;
  specifications: string;
  assignee: UserRef | null;
  deadline: string | null;
  task: { id: string; taskNumber: string; status: TaskStatus } | null;
};

export type WorkPlanDTO = {
  /** Stored status rolled up with the state of its tasks. */
  status: import("@/lib/constants").WorkPlanDisplayStatus;
  title: string;
  description: string;
  priority: TaskPriority;
  startDate: string | null;
  endDate: string | null;
  instructions: string;
  checklist: string[];
  deliverables: WorkPlanDeliverableDTO[];
  /** The Project Manager's note when the plan was sent back, or on approval. */
  note: string;
  delegated: boolean;
  submittedBy: UserRef | null;
};

export type ProjectDepartmentDTO = {
  id: string;
  department: { id: string; name: string; color: string };
  requirements: string;
  review: { status: import("@/lib/constants").DepartmentReviewStatus; note: string; by: UserRef | null; at: string | null };
  assigned: boolean;
  assignees: UserRef[];
  instructions: string;
  deliverables: { type: string; quantity: number; specifications: string }[];
  startDate: string | null;
  deadline: string | null;
  /** Null for viewers without financial access, and when no estimate was added. */
  quotation: { amount: number | null; currency: import("@/lib/constants").Currency; note: string } | null;
  task: { id: string; taskNumber: string; title: string } | null;
  /** Work status, taken from the task. Independent of the request status. */
  taskStatus: import("@/lib/constants").DepartmentTaskStatus;
  history: { at: string; actor: UserRef | null; action: string; note: string }[];
  /** The Department Head who owns this department's work: set on the project, else the department's own head. */
  head: { user: UserRef; active: boolean; source: "PROJECT" | "DEPARTMENT" } | null;
  workPlan: WorkPlanDTO | null;
  can: { approve: boolean; reject: boolean; assign: boolean; assignHead: boolean; planEdit: boolean; planSubmit: boolean; planApprove: boolean; planDistribute: boolean };
};

/** A request waiting for the Project Manager to verify it. */
export type PendingVerificationDTO = {
  projectId: string;
  code: string;
  name: string;
  client: string;
  submittedAt: string | null;
  submittedBy: UserRef | null;
  departments: string[];
};

export type HandoverDTO = {
  assignmentId: string;
  /** Whole-request status. Read-only for everyone except through the Project Manager's actions. */
  requestStatus: import("@/lib/constants").RequestStatus | null;
  status: import("@/lib/constants").PmAssignmentStatus;
  sequence: number;
  primaryPm: UserRef | null;
  supportingPms: UserRef[];
  coordinator: UserRef | null;
  handoverNotes: string;
  proposedHandoverDate: string | null;
  nominatedBy: UserRef | null;
  submittedAt: string | null;
  respondedAt: string | null;
  respondedBy: UserRef | null;
  rejectionReason: string;
  history: { at: string; actor: UserRef | null; action: string; note: string }[];
  /** Earlier nominations of this project (rejected or replaced), newest first. */
  previous: { primaryPm: UserRef | null; status: import("@/lib/constants").PmAssignmentStatus; rejectionReason: string; respondedAt: string | null }[];
  can: { respond: boolean; submit: boolean; nominate: boolean; revise: boolean };
};

export type PmOptionDTO = { id: string; name: string; avatarUrl: string | null; email: string; employeeId: string };

/** Choices for the "Project / Task" fields when raising a ticket. */
export type TicketProjectOptionDTO = { id: string; code: string; name: string };
export type TicketTaskOptionDTO = { id: string; taskNumber: string; title: string };

export type ClientDepartmentsDTO = {
  items: { id: string; department: { id: string; name: string; color: string }; requirements: string; head: { user: UserRef; active: boolean } | null }[];
  can: { edit: boolean; assignHead: boolean };
};

export type RequirementDispatchDTO = {
  requirementId: string;
  /** What this department must deliver for the requirement. */
  work: string;
  /** Who does the work; empty means the Department Head holds it. */
  assignees: UserRef[];
  department: { id: string; name: string; color: string };
  task: { id: string; taskNumber: string; status: TaskStatus } | null;
  checklist: string[];
  startDate: string | null;
  deadline: string | null;
  priority: TaskPriority;
};

export type UserAccessRowDTO = {
  id: string;
  name: string;
  email: string;
  employeeId: string;
  role: RoleRef | null;
  department: DepartmentRef | null;
  status: UserStatus;
  /** Individual settings in force right now. */
  customCount: number;
};

export type UserAccessListDTO = Paginated<UserAccessRowDTO> & {
  summary: { employees: number; roles: number; customUsers: number; recentChanges: number };
};

export type UserPermissionDTO = {
  key: string;
  label: string;
  allowed: boolean;
  inRole: boolean;
  source: "ROLE" | "GRANTED" | "RESTRICTED" | "NONE";
  editable: boolean;
  note: string | null;
  override: { reason: string; grantedBy: string; expiresAt: string | null } | null;
};

export type UserAccessDetailDTO = Omit<UserAccessRowDTO, "customCount"> & {
  projects: string[];
  heads: string[];
  leads: string[];
  /** Screens their department allows; null = unrestricted. */
  modules: string[] | null;
  permissions: UserPermissionDTO[];
};

/* ------------------------------------------------------------------ */
/* Recurring services (monthly deliverables)                           */
/* ------------------------------------------------------------------ */

export type RecurringMonthDTO = {
  period: string;
  label: string;
  /** 1-based month number within the service. */
  index: number;
  taskId: string;
  taskNumber: string;
  status: TaskStatus;
  state: MonthState;
  owner: UserRef | null;
  startDate: string | null;
  dueDate: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  completedAt: string | null;
};

export type RecurringServiceDTO = {
  id: string;
  project: { id: string; name: string; code: string };
  title: string;
  department: DepartmentRef | null;
  owner: UserRef | null;
  backupOwner: UserRef | null;
  durationType: RecurringDurationType;
  durationMonths: number | null;
  startPeriod: string;
  /** Last month, or null when unlimited. */
  endPeriod: string | null;
  deliveryDay: number;
  priority: TaskPriority;
  status: RecurringStatus;
  instructions: string;
  checklist: string[];
  progress: RecurringProgress;
  endedAt: string | null;
  endReason: string;
  createdAt: string;
  can: { manage: boolean };
};

export type RecurringServiceDetailDTO = RecurringServiceDTO & { months: RecurringMonthDTO[] };

/** A day on the company holiday calendar. `date` is the calendar day, yyyy-MM-dd. */
export type HolidayDTO = {
  id: string;
  date: string;
  name: string;
  type: import("@/lib/holidays").HolidayType;
  officeClosed: boolean;
  note: string;
  source: "UPLOAD" | "MANUAL";
  updatedBy: UserRef | null;
  updatedAt: string;
};
