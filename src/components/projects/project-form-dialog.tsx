"use client";

import { useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import useSWR from "swr";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, Plus, Repeat, Search, Sparkles, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormSurface, FormSurfaceContent, FormSurfaceDescription, FormSurfaceFooter, FormSurfaceHeader, FormSurfaceTitle, useFormDraft } from "@/components/shared/form-surface";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { FormRow } from "@/components/shared/form-row";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { EmptyState } from "@/components/shared/states";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useCurrentUser } from "@/components/providers/user-provider";
import { useDepartmentOptions, useEmployeeOptions } from "@/hooks/use-options";
import { createProjectSchema, type CreateProjectInput } from "@/lib/validations/project";
import { APPROVAL_MODE_LABELS, APPROVAL_MODES, PROJECT_STATUSES, serviceLabel, serviceShortLabel, TASK_PRIORITIES, humanize, projectStatusLabel } from "@/lib/constants";
import { statusEditError } from "@/lib/handover";
import { configRows } from "@/lib/clients/service-requirements";
import { api, fetcher, qs } from "@/lib/http";
import { handleFormError } from "@/lib/form";
import { hasPermission } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import type { ServiceTypeDTO } from "@/types/service-type";
import type { MonthlyDeliverableInput } from "@/lib/validations/recurring";
import { MAX_RECURRING_MONTHS, RECURRING_DURATION_PRESETS, addMonths, periodLabel, periodOf } from "@/lib/recurring";
import type { ClientDepartmentsDTO, ClientDTO, EmployeeOptionDTO, Paginated, ProjectDetailDTO, ProjectDTO, RequirementDTO } from "@/types/dto";

/** A client service and the departments that deliver it (Settings → Service types). */
type ClientNeed = { type: string; label: string; departments: { id: string; name: string; color: string }[] };

const LOAD_STYLE: Record<string, { label: string; bar: string; text: string }> = {
  NONE: { label: "Free", bar: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-400" },
  LOW: { label: "Light", bar: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-400" },
  MODERATE: { label: "Moderate", bar: "bg-amber-500", text: "text-amber-700 dark:text-amber-400" },
  HIGH: { label: "Busy", bar: "bg-orange-500", text: "text-orange-700 dark:text-orange-400" },
  OVERLOADED: { label: "Overloaded", bar: "bg-red-500", text: "text-red-700 dark:text-red-400" },
};

/** This week's load for one person: a short bar, the percentage and how much is open. */
function LoadMeter({ load }: { load: NonNullable<EmployeeOptionDTO["load"]> }) {
  const style = LOAD_STYLE[load.category] ?? LOAD_STYLE.MODERATE;
  const title = `${load.utilization}% of this week's hours booked · ${load.activeItems} open item(s) · ${load.availableHours}h free${load.overdue ? ` · ${load.overdue} overdue` : ""}`;
  return (
    <span className="hidden w-32 shrink-0 flex-col gap-1 sm:flex" title={title} aria-label={title}>
      <span className="flex items-center justify-between text-[11px]">
        <span className={cn("font-medium", style.text)}>{style.label}</span>
        <span className="tabular-nums text-muted-foreground">{load.utilization}% · {load.activeItems} open</span>
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-muted">
        <span className={cn("block h-full rounded-full", style.bar)} style={{ width: `${Math.min(100, Math.max(load.utilization, load.activeItems ? 4 : 0))}%` }} />
      </span>
    </span>
  );
}

type Member = { user: string; department: string; projectRole: "LEAD" | "MEMBER" | "REVIEWER" | "OBSERVER" };

const STEPS = ["Details", "Departments & team", "Delivery", "Review"] as const;
type FilledField = "name" | "description" | "notes" | "budget" | "manager" | "departments";

function initialMembers(p?: ProjectDTO & Partial<Pick<ProjectDetailDTO, "members">>): Member[] {
  return (p?.members ?? [])
    .filter((m) => m.isActive && m.department && m.projectRole !== "MANAGER" && m.user.id !== p?.manager?.id)
    .map((m) => ({ user: m.user.id, department: m.department!.id, projectRole: m.projectRole as Member["projectRole"] }));
}

function defaults(p?: ProjectDTO & Partial<Pick<ProjectDetailDTO, "notes" | "members">>, managerId?: string): CreateProjectInput {
  return {
    name: p?.name ?? "",
    client: p?.client ?? "",
    clientRef: "",
    description: p?.description ?? "",
    notes: p?.notes ?? "",
    manager: p?.manager?.id ?? managerId ?? "",
    startDate: p?.startDate?.slice(0, 10) ?? "",
    endDate: p?.endDate?.slice(0, 10) ?? "",
    priority: p?.priority ?? "MEDIUM",
    status: p?.status ?? "PLANNING",
    budget: p?.budget ?? null,
    approvalMode: p?.approvalMode ?? "DEPARTMENT",
    departments: p?.departments.map((d) => d.id) ?? [],
    members: initialMembers(p),
    departmentMessages: [],
    deliveryType: "ONE_TIME",
    monthlyDeliverables: [],
  };
}

const UNLIMITED = "__unlimited";
const CUSTOM = "__custom";
type DeliverableErrors = Partial<Record<"title" | "department" | "durationMonths" | "deliveryDay" | "owner", { message?: string }>>;

/** One monthly deliverable: what, which department, for how long, due which day, and who does it. */
function MonthlyDeliverableRow({
  index, value, departments, members, startPeriod, errors, onChange, onRemove,
}: {
  index: number;
  value: MonthlyDeliverableInput;
  departments: { id: string; name: string; color: string }[];
  members: Member[];
  startPeriod: string;
  errors?: DeliverableErrors;
  onChange: (patch: Partial<MonthlyDeliverableInput>) => void;
  onRemove: () => void;
}) {
  const months = typeof value.durationMonths === "number" ? value.durationMonths : value.durationMonths ? Number(value.durationMonths) : null;
  const preset = months == null ? UNLIMITED : (RECURRING_DURATION_PRESETS as readonly number[]).includes(months) ? String(months) : CUSTOM;
  const [custom, setCustom] = useState(preset === CUSTOM);
  const { data: people, isLoading } = useEmployeeOptions({ department: value.department, status: "ACTIVE" }, !!value.department);
  const allocated = new Set(members.filter((m) => m.department === value.department).map((m) => m.user));
  const options = people
    ?.map((p) => ({ ...p, subtitle: allocated.has(p.id) ? "Allocated to this project" : undefined }))
    .sort((a, b) => Number(allocated.has(b.id)) - Number(allocated.has(a.id)));
  const span = months ? `${periodLabel(startPeriod)} – ${periodLabel(addMonths(startPeriod, months - 1))}` : `From ${periodLabel(startPeriod)}, every month until the project closes`;
  const id = `md-${index}`;

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <FormRow label="Deliverable" htmlFor={`${id}-title`} required error={errors?.title?.message} className="flex-1">
          <Input id={`${id}-title`} value={value.title ?? ""} onChange={(ev) => onChange({ title: ev.target.value })} placeholder="e.g. Poster design, Video, SEO report" />
        </FormRow>
        <Button type="button" variant="ghost" size="icon-sm" className="mt-6" aria-label={`Remove ${value.title || "deliverable"}`} onClick={onRemove}><Trash2 /></Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormRow label="Department" htmlFor={`${id}-dept`} required error={errors?.department?.message}>
          <Select value={value.department || undefined} onValueChange={(v) => onChange({ department: v, owner: "" })}>
            <SelectTrigger id={`${id}-dept`} className="w-full"><SelectValue placeholder="Who does it?" /></SelectTrigger>
            <SelectContent>{departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
          </Select>
        </FormRow>
        <FormRow label="How many months?" htmlFor={`${id}-months`} error={errors?.durationMonths?.message} description={span}>
          <div className="flex gap-2">
            <Select
              value={custom ? CUSTOM : preset}
              onValueChange={(v) => {
                setCustom(v === CUSTOM);
                if (v === UNLIMITED) onChange({ durationMonths: null });
                else if (v !== CUSTOM) onChange({ durationMonths: Number(v) });
              }}
            >
              <SelectTrigger id={`${id}-months`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {RECURRING_DURATION_PRESETS.map((n) => <SelectItem key={n} value={String(n)}>{n} month{n === 1 ? "" : "s"}</SelectItem>)}
                <SelectItem value={CUSTOM}>Custom…</SelectItem>
                <SelectItem value={UNLIMITED}>Not fixed: until project closure</SelectItem>
              </SelectContent>
            </Select>
            {custom ? (
              <Input type="number" min={1} max={MAX_RECURRING_MONTHS} className="w-24" aria-label="Number of months" value={months ?? ""}
                onChange={(ev) => onChange({ durationMonths: ev.target.value === "" ? null : Number(ev.target.value) })} placeholder="Months" />
            ) : null}
          </div>
        </FormRow>
        <FormRow label="Due every month on day" htmlFor={`${id}-day`} error={errors?.deliveryDay?.message} description="Last day in shorter months.">
          <Input id={`${id}-day`} type="number" min={1} max={31} value={String(value.deliveryDay ?? 25)} onChange={(ev) => onChange({ deliveryDay: ev.target.value === "" ? undefined : Number(ev.target.value) })} />
        </FormRow>
        <FormRow label="Assigned employee" htmlFor={`${id}-owner`} error={errors?.owner?.message} description={value.department ? "Empty: the department head assigns each month." : "Choose a department first."}>
          <EmployeePicker id={`${id}-owner`} options={options} loading={isLoading} value={value.owner || null} onChange={(v) => onChange({ owner: v ?? "" })} allowClear disabled={!value.department} placeholder="Select employee" />
        </FormRow>
        <FormRow label="Monthly requirement" htmlFor={`${id}-notes`} className="sm:col-span-2">
          <Input id={`${id}-notes`} value={value.instructions ?? ""} onChange={(ev) => onChange({ instructions: ev.target.value })} placeholder="e.g. 12 posters per month, brand colours, client approval before posting" />
        </FormRow>
      </div>
    </div>
  );
}

/** Lists a department's active employees for allocation. */
function DepartmentAllocation({
  department,
  members,
  onToggle,
  onRole,
  filter,
  excludeIds,
  message,
  onMessage,
  withLoad,
  services,
}: {
  withLoad: boolean;
  services: string[];
  message?: string;
  onMessage?: (text: string) => void;
  department: { id: string; name: string; color: string };
  members: Member[];
  onToggle: (e: EmployeeOptionDTO) => void;
  onRole: (userId: string, role: Member["projectRole"]) => void;
  filter: string;
  excludeIds: string[];
}) {
  const { data, isLoading } = useSWR<EmployeeOptionDTO[]>(
    `/api/employees${qs({ minimal: 1, department: department.id, status: "ACTIVE", ...(withLoad ? { withLoad: 1 } : {}) })}`,
    fetcher
  );
  // Least busy first, so the people with room for this project are at the top.
  const rows = (data ?? [])
    .filter((e) => !excludeIds.includes(e.id) && (!filter || `${e.name} ${e.email} ${e.employeeId}`.toLowerCase().includes(filter.toLowerCase())))
    .sort((a, b) => (a.load && b.load ? a.load.utilization - b.load.utilization || a.load.activeItems - b.load.activeItems : 0) || a.name.localeCompare(b.name));
  const suggested = new Set(rows.filter((e) => e.load && e.load.category !== "HIGH" && e.load.category !== "OVERLOADED").slice(0, 2).map((e) => e.id));
  const selectedHere = members.filter((m) => m.department === department.id).length;

  return (
    <section className="overflow-hidden rounded-lg border">
      <header className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span className="size-2 rounded-full" style={{ backgroundColor: department.color }} />
          {department.name}
          {services.length ? <span className="font-normal text-xs text-muted-foreground">· for {services.join(", ")}</span> : null}
        </span>
        <span className="text-xs text-muted-foreground">{selectedHere} selected{withLoad && rows.length ? " · least busy first" : ""}</span>
      </header>
      {onMessage ? (
        <div className="space-y-1 border-b p-3">
          <label htmlFor={`msg-${department.id}`} className="text-xs font-medium">Message for {department.name} <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Textarea id={`msg-${department.id}`} rows={message && message.includes("\n") ? Math.min(8, message.split("\n").length + 1) : 2} maxLength={1000} value={message ?? ""} onChange={(ev) => onMessage(ev.target.value)} placeholder="e.g. Start the marketing work on 21/11/2026" />
          <p className="text-[11px] text-muted-foreground">{services.length ? "Filled in from the client's service requirements. " : ""}Becomes the instructions on this department&apos;s tasks, and is sent to its head and the people you tick below. Other departments don&apos;t see it.</p>
        </div>
      ) : null}
      {isLoading ? (
        <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
          <Spinner /> Loading employees…
        </div>
      ) : !rows.length ? (
        <p className="p-3 text-sm text-muted-foreground">{filter ? "No matches." : "No active employees in this department."}</p>
      ) : (
        <ul className="divide-y">
          {rows.map((e) => {
            const m = members.find((x) => x.user === e.id);
            return (
              <li key={e.id} className={cn("flex items-center gap-3 px-3 py-2", m && "bg-accent/40")}>
                <Checkbox id={`m-${department.id}-${e.id}`} checked={!!m} onCheckedChange={() => onToggle(e)} aria-label={`Allocate ${e.name}`} />
                <label htmlFor={`m-${department.id}-${e.id}`} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <UserAvatar name={e.name} size="sm" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 truncate text-sm">{e.name}{suggested.has(e.id) ? <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"><Sparkles className="size-2.5" />Suggested</span> : null}</span>
                    <span className="block truncate text-xs text-muted-foreground">{e.employeeId} · {humanize(e.role ?? "EMPLOYEE")}</span>
                  </span>
                </label>
                {e.load ? <LoadMeter load={e.load} /> : null}
                {m ? (
                  <Select value={m.projectRole} onValueChange={(v) => onRole(e.id, v as Member["projectRole"])}>
                    <SelectTrigger size="sm" className="w-28" aria-label={`Project role for ${e.name}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="MEMBER">Member</SelectItem>
                      <SelectItem value="LEAD">Lead</SelectItem>
                      <SelectItem value="REVIEWER">Reviewer</SelectItem>
                      <SelectItem value="OBSERVER">Observer</SelectItem>
                    </SelectContent>
                  </Select>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ProjectFormContents({
  open,
  onOpenChange,
  project,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: ProjectDetailDTO;
  onSaved?: (p: ProjectDTO) => void;
}) {
  const me = useCurrentUser();
  const isEdit = !!project;
  const [step, setStep] = useState(0);
  const [filter, setFilter] = useState("");

  const form = useForm<CreateProjectInput>({
    resolver: zodResolver(createProjectSchema) as never,
    defaultValues: defaults(project, me.role === "PROJECT_MANAGER" ? me.id : ""),
  });
  const { register, handleSubmit, control, formState, setError, setValue, trigger, getValues } = form;
  // On a form page, keep what is typed so the person can leave and come back.
  useFormDraft(form);
  const e = formState.errors;

  const { data: departments } = useDepartmentOptions(open);
  const { data: pms } = useEmployeeOptions({ role: "PROJECT_MANAGER", status: "ACTIVE" }, open && (me.role === "SUPER_ADMIN" || (me.role === "PROJECT_MANAGER" && !isEdit)));
  const [selectedDepts = [], watchedMembers = [], managerId] = useWatch({ control, name: ["departments", "members", "manager"] });
  const members = watchedMembers as Member[];
  const activeDepts = useMemo(() => (departments ?? []).filter((d) => d.status === "ACTIVE"), [departments]);

  // Create only: approved (Active) clients. Picking one fills in the project from the client's own records.
  const { data: clientList } = useSWR<Paginated<ClientDTO>>(open && !isEdit ? `/api/clients${qs({ pageSize: 100, sort: "name", status: "ACTIVE" })}` : null, fetcher, { revalidateOnFocus: false });
  const clientOptions = clientList?.items ?? [];
  const [clientLoading, setClientLoading] = useState(false);
  const [needs, setNeeds] = useState<ClientNeed[]>([]);
  const { data: serviceTypes } = useSWR<ServiceTypeDTO[]>(open && !isEdit ? "/api/service-types" : null, fetcher, { revalidateOnFocus: false });
  const canSeeLoad = hasPermission(me, "workload:view");
  /** Department id → the client services it delivers. */
  const servicesByDept = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const n of needs) for (const d of n.departments) map.set(d.id, [...(map.get(d.id) ?? []), n.label]);
    return map;
  }, [needs]);
  const selectedClientRef = useWatch({ control, name: "clientRef" }) ?? "";

  // What the last chosen client filled in, so switching clients replaces it without touching your own edits.
  const filled = useRef<Partial<Record<FilledField, string>>>({});
  /** Department messages the chosen client's requirements filled in (department id → text). */
  const autoMessages = useRef<Map<string, string>>(new Map());
  const defaultManager = me.role === "PROJECT_MANAGER" ? me.id : "";

  function autoFill(field: FilledField, value: string | number | string[] | null) {
    const empty = { name: "", description: "", notes: "", budget: null, manager: defaultManager, departments: [] }[field];
    const current = JSON.stringify(getValues(field) ?? empty);
    if (current !== JSON.stringify(empty) && current !== filled.current[field]) return;
    const next = value ?? empty;
    setValue(field, next as never, { shouldValidate: formState.isSubmitted });
    filled.current[field] = JSON.stringify(next);
    if (field === "departments") setValue("members", (getValues("members") ?? []).filter((m) => (next as string[]).includes(m.department)));
  }

  async function pickClient(id: string) {
    const c = clientOptions.find((x) => x.id === id);
    setValue("clientRef", c ? id : "");
    setValue("client", c?.name ?? "", { shouldValidate: formState.isSubmitted });
    setClientLoading(true);
    try {
      const [reqs, depts] = c
        ? await Promise.all([
            api<RequirementDTO[]>(`/api/clients/${id}/requirements`).catch(() => [] as RequirementDTO[]),
            api<ClientDepartmentsDTO>(`/api/clients/${id}/departments`).catch(() => null),
          ])
        : [[] as RequirementDTO[], null];
      const live = reqs.filter((r) => r.status !== "NOT_PROCEEDING");
      // Each service the client asked for → the departments that deliver it.
      const types = serviceTypes ?? (await api<ServiceTypeDTO[]>("/api/service-types").catch(() => [] as ServiceTypeDTO[]));
      const clientNeeds: ClientNeed[] = [...new Set(live.map((r) => r.serviceType as string))].map((type) => ({
        type,
        label: serviceShortLabel(type),
        departments: (types.find((t) => t.type === type)?.departments ?? []).filter((d) => activeDepts.some((a) => a.id === d.id)),
      }));
      setNeeds(clientNeeds);
      // Each department gets the details of the services it delivers as its message: it becomes the instructions
      // on that department's tasks and is sent to its head and the people allocated from it.
      const briefs = new Map<string, string[]>();
      for (const r of live) {
        const deptIds = clientNeeds.find((n) => n.type === r.serviceType)?.departments.map((d) => d.id) ?? [];
        if (!deptIds.length) continue;
        const rows = configRows(r.serviceType, r.config, [...(types.find((t) => t.type === r.serviceType)?.fields ?? []), ...(r.extraFields ?? [])]).map((row) => `• ${row.label}: ${row.value}`);
        const text = [`${serviceLabel(r.serviceType)}${r.summary ? `: ${r.summary}` : ""}`, ...rows].join("\n");
        for (const id of deptIds) briefs.set(id, [...(briefs.get(id) ?? []), text]);
      }
      const auto = new Map([...briefs].map(([id, parts]) => [id, parts.join("\n\n").slice(0, 1000)]));
      // Keep what the Project Manager typed; replace only what the previous client filled in.
      const own = ((getValues("departmentMessages") ?? []) as { department: string; message: string }[])
        .filter((m) => m.message.trim() && autoMessages.current.get(m.department) !== m.message);
      setValue("departmentMessages", [
        ...own,
        ...[...auto].filter(([id]) => !own.some((m) => m.department === id)).map(([department, message]) => ({ department, message })),
      ]);
      autoMessages.current = auto;
      const total = live.reduce((sum, r) => sum + (r.proposedBudget ?? 0), 0);
      // Super Admin only: for a Project Manager, switching this would silently hand the project to someone else.
      const managerId = me.role === "SUPER_ADMIN" ? c?.projectManager?.id : undefined;
      autoFill("name", c ? `${c.name} project` : null);
      autoFill("manager", managerId && pms?.some((p) => p.id === managerId) ? managerId : null);
      autoFill("description", live.map((r) => `${serviceLabel(r.serviceType)}: ${r.summary}`).join("\n").slice(0, 5000));
      autoFill("budget", total > 0 ? total : null);
      autoFill("notes", c?.notes ?? null);
      autoFill("departments", [...new Set([
        ...clientNeeds.flatMap((n) => n.departments.map((d) => d.id)),
        ...(depts?.items ?? []).map((d) => d.department.id),
      ])].filter((d) => activeDepts.some((a) => a.id === d)));
      if (c) toast.success(`Details filled in from ${c.name}`, { description: "Check them and change anything you need." });
    } finally { setClientLoading(false); }
  }

  function toggleDept(id: string) {
    const next = selectedDepts.includes(id) ? selectedDepts.filter((d) => d !== id) : [...selectedDepts, id];
    setValue("departments", next, { shouldValidate: formState.isSubmitted });
    if (!next.includes(id)) setValue("members", members.filter((m) => m.department !== id));
  }
  function toggleMember(emp: EmployeeOptionDTO) {
    const exists = members.some((m) => m.user === emp.id);
    setValue(
      "members",
      exists ? members.filter((m) => m.user !== emp.id) : [...members, { user: emp.id, department: emp.departmentId!, projectRole: "MEMBER" }]
    );
  }
  const departmentMessages = (useWatch({ control, name: "departmentMessages" }) ?? []) as { department: string; message: string }[];
  function setMessage(department: string, message: string) {
    setValue("departmentMessages", [...departmentMessages.filter((m) => m.department !== department), { department, message }]);
  }
  function setRole(userId: string, role: Member["projectRole"]) {
    setValue("members", members.map((m) => (m.user === userId ? { ...m, projectRole: role } : m)));
  }

  async function next() {
    if (step === 2 && !(await trigger(["deliveryType", "monthlyDeliverables"]))) return;
    if (step === 0) {
      const fields = ["name", "client", "description", "startDate", "endDate", "priority", "status", "budget", "approvalMode", "manager"] as const;
      if (!(await trigger(fields))) return;
      if (me.role === "SUPER_ADMIN" && !getValues("manager")) {
        setError("manager", { message: "Select a project manager" });
        return;
      }
    }
    if (step === 1 && !(await trigger("departments"))) return;
    setStep((s) => s + 1);
  }

  async function onSubmit(values: CreateProjectInput) {
    try {
      const body = { ...values, manager: values.manager || null, startDate: values.startDate || null, endDate: values.endDate || null };
      let saved: ProjectDTO;
      if (isEdit) {
        const { members: nextMembers, ...rest } = body;
        saved = await api<ProjectDTO>(`/api/projects/${project.id}`, { method: "PATCH", body: rest });
        const before = initialMembers(project);
        const after = (nextMembers ?? []) as Member[];
        const keptDepts = new Set(values.departments);
        const add = after.filter((m) => !before.some((b) => b.user === m.user));
        // Members of removed departments are ended by the department change itself.
        const remove = before.filter((b) => keptDepts.has(b.department) && !after.some((m) => m.user === b.user)).map((b) => b.user);
        const update = after.filter((m) => before.some((b) => b.user === m.user && b.projectRole !== m.projectRole)).map((m) => ({ user: m.user, projectRole: m.projectRole }));
        if (add.length || remove.length || update.length) {
          await api(`/api/projects/${project.id}/members`, { method: "POST", body: { add, remove, update } });
        }
        toast.success("Project updated");
      } else {
        saved = await api<ProjectDTO>("/api/projects", { method: "POST", body });
        toast.success(`${saved.name} created`, { description: `Project ID ${saved.code}` });
      }
      onSaved?.(saved);
      onOpenChange(false);
    } catch (err) {
      handleFormError(err, setError);
      const errs = Object.keys(form.formState.errors);
      if (!isEdit && errs.some((k) => k.startsWith("monthlyDeliverables"))) setStep(2);
      else if (!isEdit && step !== 0 && errs.some((k) => !["departments", "members", "deliveryType"].includes(k))) setStep(0);
    }
  }

  const values = useWatch({ control });
  const managerName =
    pms?.find((p) => p.id === managerId)?.name ?? (me.role === "PROJECT_MANAGER" && (!managerId || managerId === me.id) ? me.name : project?.manager?.name ?? "—");

  const details = (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormRow label="Client" htmlFor="p-client" error={e.client?.message} description={isEdit ? undefined : clientLoading ? "Filling in details…" : clientList && !clientOptions.length ? "No approved clients yet. A client appears here once it is approved." : "Choose an approved client first to fill in the details below."} className="sm:col-span-2">
        {isEdit ? <Input id="p-client" placeholder="Client or internal" {...register("client")} /> : (
          <Select value={selectedClientRef || "__none"} onValueChange={(v) => void pickClient(v === "__none" ? "" : v)} disabled={clientLoading}>
            <SelectTrigger id="p-client" className="w-full"><SelectValue placeholder={clientList ? "Select a client" : "Loading clients…"} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none">No client / internal</SelectItem>
              {clientOptions.map((c) => <SelectItem key={c.id} value={c.id}>{c.name} · {c.clientCode}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </FormRow>
      <FormRow label="Project name" htmlFor="p-name" required error={e.name?.message}>
        <Input id="p-name" placeholder="e.g. Acme website redesign" aria-invalid={!!e.name} {...register("name")} />
      </FormRow>
      {me.role === "SUPER_ADMIN" || (me.role === "PROJECT_MANAGER" && !isEdit) ? (
        <FormRow label="Project manager" htmlFor="p-manager" required error={e.manager?.message} description={me.role === "PROJECT_MANAGER" ? "You by default. Choose another Project Manager to hand this project to them." : undefined}>
          <Controller
            control={control}
            name="manager"
            render={({ field }) => (
              <EmployeePicker id="p-manager" options={pms} value={field.value || null} onChange={(v) => field.onChange(v ?? "")} placeholder="Select a project manager" invalid={!!e.manager} />
            )}
          />
        </FormRow>
      ) : (
        <FormRow label="Project manager" description={me.role === "PROJECT_MANAGER" ? "You manage the projects you create." : undefined}>
          <Input value={managerName} disabled />
        </FormRow>
      )}
      <FormRow label="Description" htmlFor="p-desc" error={e.description?.message} className="sm:col-span-2">
        <Textarea id="p-desc" rows={3} placeholder="Goals, scope and deliverables" {...register("description")} />
      </FormRow>
      <FormRow label="Start date" htmlFor="p-start" error={e.startDate?.message}>
        <Input id="p-start" type="date" {...register("startDate")} />
      </FormRow>
      <FormRow label="Deadline" htmlFor="p-end" error={e.endDate?.message}>
        <Input id="p-end" type="date" aria-invalid={!!e.endDate} {...register("endDate")} />
      </FormRow>
      <FormRow label="Priority" htmlFor="p-priority">
        <Controller control={control} name="priority" render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id="p-priority" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{humanize(p)}</SelectItem>)}</SelectContent>
          </Select>
        )} />
      </FormRow>
      {me.role === "SUPER_ADMIN" || me.role === "PROJECT_MANAGER" ? <FormRow label="Status" htmlFor="p-status">
        <Controller control={control} name="status" render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id="p-status" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{PROJECT_STATUSES.filter((status) => project ? !statusEditError(project.status, status) : !["DRAFT", "HANDOVER_PENDING", "PM_ACCEPTED", "PM_REJECTED"].includes(status)).map((p) => <SelectItem key={p} value={p}>{projectStatusLabel(p)}</SelectItem>)}</SelectContent>
          </Select>
        )} />
      </FormRow> : null}
      <FormRow label="Budget (optional)" htmlFor="p-budget" error={e.budget?.message}>
        <Input id="p-budget" type="number" min={0} step="0.01" placeholder="0.00" {...register("budget", { setValueAs: (v) => (v === "" || v === null ? null : Number(v)) })} />
      </FormRow>
      <FormRow label="Task approval" htmlFor="p-approval" description="Default reviewer for tasks; can be changed per task.">
        <Controller control={control} name="approvalMode" render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id="p-approval" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{APPROVAL_MODES.map((m) => <SelectItem key={m} value={m}>{APPROVAL_MODE_LABELS[m]}</SelectItem>)}</SelectContent>
          </Select>
        )} />
      </FormRow>
      <FormRow label="Notes" htmlFor="p-notes" error={e.notes?.message} className="sm:col-span-2">
        <Textarea id="p-notes" rows={2} placeholder="Internal notes" {...register("notes")} />
      </FormRow>
    </div>
  );

  const team = (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-medium">1. Select participating departments</p>
        {needs.length ? (
          <div className="mb-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
            <p className="text-xs font-medium">{values.client || "The client"} needs</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {needs.map((n) => (
                <li key={n.type} className="rounded-md border bg-background px-2 py-1 text-xs">
                  <span className="font-medium">{n.label}</span>
                  <span className="text-muted-foreground"> → {n.departments.length ? n.departments.map((d) => d.name).join(", ") : "no department set"}</span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-[11px] text-muted-foreground">These departments are ticked for you, and each one&apos;s message below already holds the requirement details for its services. When you create the project they go to that department&apos;s head and the people you allocate, as their task instructions.</p>
          </div>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-2">
          {activeDepts.map((d) => {
            const on = selectedDepts.includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => toggleDept(d.id)}
                aria-pressed={on}
                className={cn("flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/50", on && "border-primary bg-accent/50")}
              >
                <span className={cn("flex size-4 items-center justify-center rounded border", on && "border-primary bg-primary text-primary-foreground")}>
                  {on ? <Check className="size-3" /> : null}
                </span>
                <span className="size-2 rounded-full" style={{ backgroundColor: d.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{d.name}</span>
                  {servicesByDept.get(d.id)?.length ? <span className="block truncate text-[11px] text-primary">Needed for {servicesByDept.get(d.id)!.join(", ")}</span> : null}
                </span>
                <span className="font-mono text-xs text-muted-foreground">{d.code}</span>
              </button>
            );
          })}
        </div>
        {e.departments?.message ? <p className="mt-1 text-xs text-destructive">{e.departments.message}</p> : null}
      </div>
      <div>
        <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium">2. Allocate employees from those departments <span className="font-normal text-muted-foreground">({members.length} selected)</span></p>
          {selectedDepts.length ? (
            <div className="relative sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={filter} onChange={(ev) => setFilter(ev.target.value)} placeholder="Filter people…" className="h-8 pl-7 text-sm" />
            </div>
          ) : null}
        </div>
        {!selectedDepts.length ? (
          <div className="rounded-lg border border-dashed">
            <EmptyState icon={Users} title="Select a department first" description="Employees load per department. Only the people you tick are added to the project." className="py-8" />
          </div>
        ) : (
          <div className="space-y-3">
            {activeDepts.filter((d) => selectedDepts.includes(d.id)).map((d) => (
              <DepartmentAllocation key={d.id} department={d} withLoad={canSeeLoad} services={servicesByDept.get(d.id) ?? []} members={members} onToggle={toggleMember} onRole={setRole} filter={filter} excludeIds={managerId ? [managerId] : []} message={departmentMessages.find((m) => m.department === d.id)?.message} onMessage={isEdit ? undefined : (t) => setMessage(d.id, t)} />
            ))}
          </div>
        )}
        {e.members?.message ? <p className="mt-1 text-xs text-destructive">{e.members.message}</p> : null}
      </div>
    </div>
  );

  const deliveryType = values.deliveryType ?? "ONE_TIME";
  const deliverables = (values.monthlyDeliverables ?? []) as MonthlyDeliverableInput[];
  const startPeriod = periodOf(values.startDate ? new Date(`${values.startDate}T00:00:00Z`) : new Date());
  const projectDepts = activeDepts.filter((d) => selectedDepts.includes(d.id));
  const setDeliverables = (next: MonthlyDeliverableInput[]) => setValue("monthlyDeliverables", next, { shouldValidate: formState.isSubmitted });
  const addDeliverable = (title = "", department = projectDepts.length === 1 ? projectDepts[0].id : "") =>
    setDeliverables([...deliverables, { title, department, durationMonths: null, deliveryDay: 25, owner: members.find((m) => m.department === department)?.user ?? "", instructions: "" }]);
  const deliverableErrors = e.monthlyDeliverables as unknown as (DeliverableErrors | undefined)[] & { message?: string; root?: { message?: string } } | undefined;
  const suggestions = needs
    .map((n) => ({ label: n.label, department: n.departments.find((d) => selectedDepts.includes(d.id))?.id ?? "" }))
    .filter((n) => !deliverables.some((d) => d.title === n.label));

  const delivery = (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-medium">How does the client need this project delivered?</p>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Delivery">
          {([
            ["ONE_TIME", "One-time", "Delivered once. Tasks work exactly as they do today."],
            ["MONTHLY", "Monthly", "Recurring work, e.g. posters or videos every month. Each month becomes its own task."],
          ] as const).map(([v, label, hint]) => (
            <button key={v} type="button" role="radio" aria-checked={deliveryType === v}
              onClick={() => {
                setValue("deliveryType", v);
                // One-time keeps no monthly rows: hidden, half-filled rows must not block saving.
                if (v === "ONE_TIME") setValue("monthlyDeliverables", []);
                else if (!deliverables.length) addDeliverable();
              }}
              className={cn("rounded-lg border p-3 text-left transition hover:bg-muted/50", deliveryType === v && "border-primary bg-accent/50 ring-2 ring-primary/20")}>
              <span className="flex items-center gap-1.5 text-sm font-medium">{v === "MONTHLY" ? <Repeat className="size-3.5" /> : null}{label}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </button>
          ))}
        </div>
      </div>

      {deliveryType === "MONTHLY" ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Add each deliverable the client needs every month. Months start in <strong className="font-medium text-foreground">{periodLabel(startPeriod)}</strong> (the project start date).
            If no duration is chosen it runs every month until the project is closed. Each month&apos;s task opens on the 1st of that month.
          </p>
          {suggestions.length ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">From the client&apos;s services:</span>
              {suggestions.map((n) => (
                <Button key={n.label} type="button" size="sm" variant="outline" className="h-7" onClick={() => addDeliverable(n.label, n.department)}><Plus /> {n.label}</Button>
              ))}
            </div>
          ) : null}
          {deliverables.map((d, i) => (
            <MonthlyDeliverableRow
              key={i}
              index={i}
              value={d}
              departments={projectDepts}
              members={members}
              startPeriod={startPeriod}
              errors={deliverableErrors?.[i]}
              onChange={(patch) => setDeliverables(deliverables.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
              onRemove={() => setDeliverables(deliverables.filter((_, j) => j !== i))}
            />
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => addDeliverable()}><Plus /> Add monthly deliverable</Button>
          {deliverableErrors?.message ?? deliverableErrors?.root?.message ? <p className="text-xs text-destructive">{deliverableErrors?.message ?? deliverableErrors?.root?.message}</p> : null}
        </div>
      ) : null}
    </div>
  );

  const review = (
    <div className="space-y-4 text-sm">
      <dl className="grid gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
        <div><dt className="text-xs text-muted-foreground">Project</dt><dd className="font-medium">{values.name}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Client</dt><dd>{values.client || "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Manager</dt><dd>{managerName}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Dates</dt><dd>{values.startDate || "—"} → {values.endDate || "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Priority / status</dt><dd>{humanize(values.priority ?? "MEDIUM")} · {projectStatusLabel(values.status ?? "PLANNING")}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Task approval</dt><dd>{APPROVAL_MODE_LABELS[values.approvalMode ?? "DEPARTMENT"]}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Delivery</dt><dd>{deliveryType === "MONTHLY" ? `Monthly · ${deliverables.length} deliverable(s)` : "One-time"}</dd></div>
      </dl>
      {deliveryType === "MONTHLY" && deliverables.length ? (
        <ul className="space-y-1.5 rounded-lg border p-3">
          {deliverables.map((d, i) => {
            const m = d.durationMonths ? Number(d.durationMonths) : null;
            return (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium"><Repeat className="size-3.5 text-sky-600" />{d.title}</span>
                <span className="text-muted-foreground">
                  {projectDepts.find((x) => x.id === d.department)?.name ?? "—"} · {m ? `${m} month${m === 1 ? "" : "s"} (${periodLabel(startPeriod)} – ${periodLabel(addMonths(startPeriod, m - 1))})` : "every month until closure"} · due day {String(d.deliveryDay ?? 25)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="space-y-2">
        {activeDepts.filter((d) => selectedDepts.includes(d.id)).map((d) => (
          <div key={d.id} className="flex items-center justify-between rounded-lg border px-3 py-2">
            <span className="flex items-center gap-2 font-medium"><span className="size-2 rounded-full" style={{ backgroundColor: d.color }} />{d.name}</span>
            <span className="text-muted-foreground">{members.filter((m) => m.department === d.id).length} employee(s)</span>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">The project manager is added to the team automatically. {deliveryType === "MONTHLY" ? <><strong className="font-medium text-foreground">Each monthly deliverable gets one task per month</strong> (only the current month&apos;s task is created now; each later month&apos;s task opens on the 1st of that month). Departments without a monthly deliverable get the usual task. </> : null}<strong className="font-medium text-foreground">Each allocated person gets their own task in My Tasks</strong> when you save; a department with nobody allocated sends its task to its Department Head. The department message becomes the task&apos;s instructions. People allocated later from the Team tab get theirs too.</p>
    </div>
  );

  return (
    <FormSurface open={open} onOpenChange={(o) => !formState.isSubmitting && onOpenChange(o)}>
      <FormSurfaceContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <FormSurfaceHeader>
          <FormSurfaceTitle>{isEdit ? `Edit ${project.name}` : "Create project"}</FormSurfaceTitle>
          <FormSurfaceDescription>
            {isEdit ? "Update project details, departments and allocated employees." : "Set up the project, choose departments and allocate specific employees."}
          </FormSurfaceDescription>
        </FormSurfaceHeader>
        {!isEdit ? (
          <ol className="flex items-center gap-2 text-xs">
            {STEPS.map((label, i) => (
              <li key={label} className="flex items-center gap-2">
                <span className={cn("flex size-5 items-center justify-center rounded-full border text-[11px] font-semibold", i < step && "border-primary bg-primary text-primary-foreground", i === step && "border-primary text-primary")}>
                  {i < step ? <Check className="size-3" /> : i + 1}
                </span>
                <span className={cn("hidden sm:inline", i === step ? "font-medium" : "text-muted-foreground")}>{label}</span>
                {i < STEPS.length - 1 ? <span className="h-px w-6 bg-border" /> : null}
              </li>
            ))}
          </ol>
        ) : null}
        <form id="project-form" onSubmit={handleSubmit(onSubmit)} noValidate>
          {isEdit ? (
            <div className="space-y-6">
              {details}
              <div className="border-t pt-5">
                <h3 className="mb-3 text-sm font-semibold">Departments &amp; team</h3>
                {team}
              </div>
            </div>
          ) : step === 0 ? details : step === 1 ? team : step === 2 ? delivery : review}
        </form>
        <FormSurfaceFooter>
          {!isEdit && step > 0 ? (
            <Button key="back" type="button" variant="outline" onClick={() => setStep((s) => s - 1)} disabled={formState.isSubmitting} className="sm:mr-auto">
              <ArrowLeft /> Back
            </Button>
          ) : (
            <Button key="cancel" type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={formState.isSubmitting}>Cancel</Button>
          )}
          {/* Distinct keys: React must not reuse the "Next" <button> as the submit button,
              or the click that advances to the last step would also submit the form. */}
          {!isEdit && step < STEPS.length - 1 ? (
            <Button key="next" type="button" onClick={next}>Next <ArrowRight /></Button>
          ) : (
            <Button key="submit" type="submit" form="project-form" disabled={formState.isSubmitting}>
              {formState.isSubmitting ? <Spinner /> : null}
              {isEdit ? "Save changes" : "Create project"}
            </Button>
          )}
        </FormSurfaceFooter>
      </FormSurfaceContent>
    </FormSurface>
  );
}

/** Reset the wizard by mounting a fresh editing session for each opening. */
export function ProjectFormDialog(props: React.ComponentProps<typeof ProjectFormContents>) {
  return props.open ? <ProjectFormContents {...props} /> : null;
}
