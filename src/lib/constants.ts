/**
 * Domain constants shared by the server (models, services) and the client (UI).
 * Keep this file free of server-only imports.
 */

export const ROLE_KEYS = [
  "SUPER_ADMIN",
  "PROJECT_MANAGER",
  "SALES_EXECUTIVE",
  "DEPARTMENT_HEAD",
  "TEAM_LEADER",
  "EMPLOYEE",
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_META: Record<
  RoleKey,
  { name: string; level: number; description: string }
> = {
  SUPER_ADMIN: {
    name: "Super Admin",
    level: 100,
    description: "Full company-wide access, user and system administration.",
  },
  PROJECT_MANAGER: {
    name: "Project Manager",
    level: 80,
    description: "Manages authorized projects, teams, tasks and tickets.",
  },
  SALES_EXECUTIVE: {
    name: "Sales Executive",
    level: 50,
    description: "Owns clients and prepares project proposals for hand-over.",
  },
  DEPARTMENT_HEAD: {
    name: "Department Head",
    level: 60,
    description: "Manages department employees, reviews and approves work.",
  },
  TEAM_LEADER: {
    name: "Team Leader",
    level: 40,
    description: "Distributes subtasks and reviews team progress.",
  },
  EMPLOYEE: {
    name: "Employee",
    level: 10,
    description: "Works on assigned tasks and submits daily updates.",
  },
};

export const USER_STATUSES = ["ACTIVE", "INACTIVE"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const DEPARTMENT_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type DepartmentStatus = (typeof DEPARTMENT_STATUSES)[number];

export const PROJECT_STATUSES = [
  // Sales-to-delivery handover. A project in these states has no manager until a PM accepts it.
  "DRAFT",
  "HANDOVER_PENDING",
  "PM_ACCEPTED",
  "PM_REJECTED",
  "PLANNING",
  "ACTIVE",
  "ON_HOLD",
  "COMPLETED",
  "CANCELLED",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
/** A finished project is shown as "Closed" (stored as COMPLETED; tasks and tickets keep "Completed"). */
export const projectStatusLabel = (status: ProjectStatus): string => (status === "COMPLETED" ? "Closed" : humanize(status));
/** Statuses that count as "in flight" for dashboards and deletion guards. */
export const OPEN_PROJECT_STATUSES: ProjectStatus[] = ["PLANNING", "ACTIVE", "ON_HOLD"];
/** Statuses owned by the handover workflow: only the handover actions may move a project out of them. */
export const HANDOVER_PROJECT_STATUSES: ProjectStatus[] = ["DRAFT", "HANDOVER_PENDING", "PM_REJECTED"];

export const PROJECT_MEMBER_ROLES = [
  "MANAGER",
  "LEAD",
  "MEMBER",
  "REVIEWER",
  "OBSERVER",
] as const;
export type ProjectMemberRole = (typeof PROJECT_MEMBER_ROLES)[number];

export const TASK_STATUSES = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "ON_HOLD",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "COMPLETED",
  "CANCELLED",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const CLOSED_TASK_STATUSES: TaskStatus[] = ["COMPLETED", "CANCELLED"];
export const OPEN_TASK_STATUSES: TaskStatus[] = TASK_STATUSES.filter(
  (s) => !CLOSED_TASK_STATUSES.includes(s)
);
/** Progress buckets (see lib/progress.ts for the full definition). */
export const IN_PROGRESS_BUCKET: TaskStatus[] = ["IN_PROGRESS", "IN_REVIEW", "CHANGES_REQUESTED"];
export const PENDING_BUCKET: TaskStatus[] = ["BACKLOG", "TODO", "ON_HOLD"];
/** Statuses that require every dependency to be resolved first. */
export const DEPENDENCY_GATED_STATUSES: TaskStatus[] = ["IN_PROGRESS", "IN_REVIEW", "COMPLETED"];

/** Who must approve a task submitted for review. */
export const APPROVAL_MODES = ["DEPARTMENT", "PROJECT_MANAGER"] as const;
export const WORK_APPROVAL_STATUSES = ["NOT_REQUIRED", "PENDING", "APPROVED", "CHANGES_REQUESTED"] as const;
export type WorkApprovalStatus = (typeof WORK_APPROVAL_STATUSES)[number];
export type ApprovalMode = (typeof APPROVAL_MODES)[number];
export const APPROVAL_MODE_LABELS: Record<ApprovalMode, string> = {
  DEPARTMENT: "Department Head or Team Leader",
  PROJECT_MANAGER: "Project Manager",
};

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const MILESTONE_STATUSES = ["PENDING", "IN_PROGRESS", "COMPLETED", "MISSED"] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  "SYSTEM",
  "ACCOUNT",
  "DEPARTMENT",
  "PROJECT",
  "TASK",
  "TICKET",
  "REVIEW",
  "CLIENT",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
export const DEFAULT_PAGE_SIZE = 10;
export const MAX_PAGE_SIZE = 100;

export function roleName(key: RoleKey | string | undefined | null): string {
  if (!key) return "—";
  return ROLE_META[key as RoleKey]?.name ?? key;
}

const LABEL_OVERRIDES: Record<string, string> = { TODO: "To Do" };

export function humanize(value: string): string {
  if (LABEL_OVERRIDES[value]) return LABEL_OVERRIDES[value];
  if (TICKET_STATUS_LABELS[value]) return TICKET_STATUS_LABELS[value];
  return value
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/* ------------------------------------------------------------------ */
/* Cross-department tickets                                            */
/* ------------------------------------------------------------------ */

/**
 * How a raised ticket is routed. DIRECT ("Automatic department routing"): assigned straight to the selected
 * employee, no approval. PROJECT_MANAGER: the selected PM approves and assigns. Null on older tickets
 * (no PM = the target department's Project Managers approve).
 */
export const TICKET_ROUTINGS = ["DIRECT", "PROJECT_MANAGER"] as const;
export type TicketRouting = (typeof TICKET_ROUTINGS)[number];

export const TICKET_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "UNDER_REVIEW",
  "PENDING_CLARIFICATION",
  "APPROVED",
  "UNASSIGNED",
  "ASSIGNED",
  "IN_PROGRESS",
  "ON_HOLD",
  "SUBMITTED_FOR_REVIEW",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_CLOSED_STATUSES: TicketStatus[] = ["COMPLETED", "REJECTED", "CANCELLED"];
/** Submitted and not finished yet. */
export const TICKET_OPEN_STATUSES: TicketStatus[] = TICKET_STATUSES.filter((s) => s !== "DRAFT" && !TICKET_CLOSED_STATUSES.includes(s));
/** Waiting on the target department's Project Manager. */
export const TICKET_TRIAGE_STATUSES: TicketStatus[] = ["PENDING_APPROVAL", "UNDER_REVIEW", "UNASSIGNED"];
/** Counts against an employee's capacity. */
export const TICKET_ACTIVE_WORK_STATUSES: TicketStatus[] = ["ASSIGNED", "IN_PROGRESS", "ON_HOLD"];
export const TICKET_STATUS_LABELS: Record<string, string> = {
  PENDING_APPROVAL: "Pending Approval",
  SUBMITTED_FOR_REVIEW: "Review Pending",
};

/**
 * State of the deliverable review, independent of the ticket status. `NONE` = no work submitted yet.
 * Rejected work goes back to the assignee (ticket status IN_PROGRESS) with CHANGES_REQUESTED.
 */
export const REVIEW_STATUSES = ["NONE", "PENDING", "CHANGES_REQUESTED", "APPROVED"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  NONE: "Not submitted",
  PENDING: "Pending review",
  CHANGES_REQUESTED: "Changes requested",
  APPROVED: "Approved",
};
/** A review that has been waiting this long counts as overdue in the review queue. */
export const REVIEW_OVERDUE_HOURS = 48;

export const TICKET_CATEGORIES = ["Design", "Development", "Content", "Marketing", "Support", "Other"] as const;

/** Suggested deliverable types. Any other type can be typed in; these are only suggestions. */
export const DELIVERABLE_TYPES = [
  "Video",
  "Reel",
  "Photo",
  "Product Image",
  "Social Media Post",
  "Story",
  "Banner",
  "Poster",
  "Flyer",
  "Logo",
  "Brochure",
  "Thumbnail",
  "Web Page",
  "Blog Article",
  "Email Template",
] as const;
export const DELIVERABLE_LIMIT = 20;
export const DELIVERABLE_MAX_QUANTITY = 1000;
/**
 * Derived from the quantities, never stored, so it can't disagree with them.
 * COMPLETED only once the full quantity is verified by the reviewer.
 */
export const DELIVERABLE_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "AWAITING_VERIFICATION", "COMPLETED"] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];
export const DELIVERABLE_STATUS_LABELS: Record<DeliverableStatus, string> = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  AWAITING_VERIFICATION: "Awaiting verification",
  COMPLETED: "Completed",
};

/** Workload model used when a Project Manager picks an assignee. */
export const EMPLOYEE_CAPACITY_ITEMS = 5;
export const EMPLOYEE_CAPACITY_HOURS = 40;
export type Availability = "AVAILABLE" | "LIMITED" | "FULL";

/* ------------------------------------------------------------------ */
/* Clients                                                             */
/* ------------------------------------------------------------------ */

export const CLIENT_STATUSES = ["DRAFT", "PROSPECT", "ACTIVE", "INACTIVE", "ARCHIVED"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];
/** Not approved yet: waiting for the Project Manager (PROSPECT) or sent back by them (DRAFT). */
export const isUnapprovedClient = (status: ClientStatus) => status === "PROSPECT" || status === "DRAFT";

/** INR is the default; amounts are always stored with their own currency code, never mixed. */
export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "INR";

export const BUSINESS_CATEGORIES = [
  "Retail & E-commerce",
  "Real Estate",
  "Healthcare",
  "Education",
  "Hospitality & Travel",
  "Food & Beverage",
  "Manufacturing",
  "Technology & Software",
  "Financial Services",
  "Media & Entertainment",
  "Non-profit",
  "Other",
] as const;

/**
 * How much of a client record a user may see.
 * FULL: everything, including GST, billing and internal notes.
 * LIMITED: identity and contact person only (project-side leaders).
 * MINIMAL: just enough to know who the work is for.
 */
export const CLIENT_VIEW_LEVELS = ["FULL", "LIMITED", "MINIMAL"] as const;
export type ClientViewLevel = (typeof CLIENT_VIEW_LEVELS)[number];

export const CLIENT_HISTORY_ACTIONS = [
  "CREATED",
  "UPDATED",
  "STATUS_CHANGED",
  "OWNER_CHANGED",
  "CONTACT_ADDED",
  "CONTACT_UPDATED",
  "CONTACT_REMOVED",
  "DUPLICATE_OVERRIDE",
  "DUPLICATE_ACKNOWLEDGED",
  "MIGRATED",
  "REQUIREMENT_ADDED",
  "REQUIREMENT_UPDATED",
  "REQUIREMENT_STATUS_CHANGED",
  "REQUIREMENT_REMOVED",
  "PROJECT_HANDOVER",
] as const;
export type ClientHistoryAction = (typeof CLIENT_HISTORY_ACTIONS)[number];

export const DUPLICATE_REVIEW_STATUSES = ["OPEN", "NOT_DUPLICATE", "CONFIRMED_DUPLICATE"] as const;
export type DuplicateReviewStatus = (typeof DUPLICATE_REVIEW_STATUSES)[number];
export const DUPLICATE_REVIEW_SOURCES = ["MIGRATION", "CREATE_WARNING", "CREATE_OVERRIDE"] as const;
export type DuplicateReviewSource = (typeof DUPLICATE_REVIEW_SOURCES)[number];

/** Names similar at or above this Dice score (0-1) raise a soft warning. */
export const CLIENT_NAME_SIMILARITY_THRESHOLD = 0.78;
export const MIGRATION_SOURCE_PROJECT_CLIENT = "project-client-string";

/* ------------------------------------------------------------------ */
/* Service requirements and project handover                           */
/* ------------------------------------------------------------------ */

export const SERVICE_TYPES = ["SMM", "SEM", "SEO", "WEBSITE", "VIDEO", "QUICK_WORK"] as const;
export type BuiltinServiceType = (typeof SERVICE_TYPES)[number];
/** Service types a Super Admin adds are stored as `CUSTOM:<name>`, so records keep their label if the type is deleted. */
export const CUSTOM_SERVICE_PREFIX = "CUSTOM:";
export const MAX_SERVICE_NAME = 60;
export type ServiceType = BuiltinServiceType | `CUSTOM:${string}`;
export const SERVICE_LABELS: Record<BuiltinServiceType, string> = {
  SMM: "Social Media Marketing (SMM)",
  SEM: "Search Engine Marketing (SEM)",
  SEO: "Search Engine Optimization (SEO)",
  WEBSITE: "Website Development",
  VIDEO: "Video Production",
  QUICK_WORK: "Quick Work",
};
export const SERVICE_SHORT_LABELS: Record<BuiltinServiceType, string> = { SMM: "SMM", SEM: "SEM", SEO: "SEO", WEBSITE: "Website", VIDEO: "Video", QUICK_WORK: "Quick work" };
export const isCustomService = (type: string): type is `CUSTOM:${string}` =>
  type.startsWith(CUSTOM_SERVICE_PREFIX) && type.length > CUSTOM_SERVICE_PREFIX.length && type.length <= CUSTOM_SERVICE_PREFIX.length + MAX_SERVICE_NAME;
export const isServiceType = (type: unknown): type is ServiceType =>
  typeof type === "string" && ((SERVICE_TYPES as readonly string[]).includes(type) || isCustomService(type));
export const serviceLabel = (type: string) => (isCustomService(type) ? type.slice(CUSTOM_SERVICE_PREFIX.length) : SERVICE_LABELS[type as BuiltinServiceType] ?? type);
export const serviceShortLabel = (type: string) => (isCustomService(type) ? serviceLabel(type) : SERVICE_SHORT_LABELS[type as BuiltinServiceType] ?? type);

/** A requirement is pre-sales information. Only APPROVED requirements can be converted into project scope. */
export const REQUIREMENT_STATUSES = ["INTERESTED", "REQUIREMENT_COLLECTED", "QUOTED", "APPROVED", "NOT_PROCEEDING"] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];
export const REQUIREMENT_STATUS_LABELS: Record<RequirementStatus, string> = {
  INTERESTED: "Interested",
  REQUIREMENT_COLLECTED: "Requirement collected",
  QUOTED: "Quoted",
  APPROVED: "Approved",
  NOT_PROCEEDING: "Not proceeding",
};

/** Every nomination of a PM is one row. Exactly one row per project is "current". */
/** The Project Manager's verdict on one department the Sales team asked for. */
export const DEPARTMENT_REVIEW_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type DepartmentReviewStatus = (typeof DEPARTMENT_REVIEW_STATUSES)[number];
export const DEPARTMENT_ASSIGNMENT_STATUSES = ["NOT_ASSIGNED", "ASSIGNED"] as const;
export type DepartmentAssignmentStatus = (typeof DEPARTMENT_ASSIGNMENT_STATUSES)[number];

/** Whole-request status. Derived from the handover and the department rows; only the Project Manager's actions move it. */
export const REQUEST_STATUSES = ["PENDING_VERIFICATION", "VERIFIED", "PARTIALLY_ASSIGNED", "ASSIGNED", "REJECTED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  PENDING_VERIFICATION: "Pending verification",
  VERIFIED: "Verified",
  PARTIALLY_ASSIGNED: "Partially assigned",
  ASSIGNED: "Assigned",
  REJECTED: "Rejected",
};

/** Department task status, independent of the request status. Derived from the linked task. */
/** Stored state of a department's work plan. IN_PROGRESS / PARTIALLY_COMPLETED / COMPLETED are derived from its tasks. */
export const WORK_PLAN_STATUSES = ["DRAFT", "PENDING_PM_APPROVAL", "APPROVED"] as const;
export type WorkPlanStatus = (typeof WORK_PLAN_STATUSES)[number];
export type WorkPlanDisplayStatus = WorkPlanStatus | "IN_PROGRESS" | "PARTIALLY_COMPLETED" | "COMPLETED";
export const WORK_PLAN_STATUS_LABELS: Record<WorkPlanDisplayStatus, string> = {
  DRAFT: "Draft", PENDING_PM_APPROVAL: "Pending Project Manager approval", APPROVED: "Approved", IN_PROGRESS: "In progress", PARTIALLY_COMPLETED: "Partially completed", COMPLETED: "Completed",
};

export const DEPARTMENT_TASK_STATUSES = ["NOT_CREATED", "ASSIGNED", "IN_PROGRESS", "UNDER_REVIEW", "COMPLETED", "ON_HOLD"] as const;
export type DepartmentTaskStatus = (typeof DEPARTMENT_TASK_STATUSES)[number];
export const DEPARTMENT_TASK_STATUS_LABELS: Record<DepartmentTaskStatus, string> = {
  NOT_CREATED: "Not created",
  ASSIGNED: "Assigned",
  IN_PROGRESS: "In progress",
  UNDER_REVIEW: "Under review",
  COMPLETED: "Completed",
  ON_HOLD: "On hold",
};

export const PM_ASSIGNMENT_STATUSES = ["DRAFT", "PENDING", "ACCEPTED", "REJECTED", "SUPERSEDED"] as const;
export type PmAssignmentStatus = (typeof PM_ASSIGNMENT_STATUSES)[number];

export const PROJECT_SERVICE_STATUSES = ["PLANNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"] as const;
export type ProjectServiceStatus = (typeof PROJECT_SERVICE_STATUSES)[number];

export const MIN_REJECTION_REASON = 10;

/** Limits for the job roles listed under a department. */
export const MAX_JOB_ROLE_NAME = 80;
export const MAX_JOB_ROLES = 50;
