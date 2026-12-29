"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { FormRow } from "@/components/shared/form-row";
import { useCan } from "@/components/providers/user-provider";
import { useEmployeeOptions, useTaskDepartmentOptions } from "@/hooks/use-options";
import { useProjectOptions, useProjectTeam } from "@/hooks/use-work-options";
import { TASK_PRIORITIES, humanize, type TaskPriority } from "@/lib/constants";
import { api, ApiClientError, fetcher, qs } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { ClientDTO, Paginated } from "@/types/dto";
import type { ServiceTypeDTO } from "@/types/service-type";

const NO_CLIENT = "none";

/** A "Quick work" button and its form: existing or new project, then service, department and employee. */
export function QuickWorkButton({ size, project }: { size?: "sm" | "default"; project?: string }) {
  const [open, setOpen] = useState(false);
  if (!useCan("task:create")) return null;
  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}><Zap /> Quick work</Button>
      {open ? <QuickWorkDialog open={open} onOpenChange={setOpen} project={project} /> : null}
    </>
  );
}

export function QuickWorkDialog({ open, onOpenChange, project: initialProject }: { open: boolean; onOpenChange: (o: boolean) => void; project?: string }) {
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const canCreateProject = useCan("project:manage");
  const [mode, setMode] = useState<"EXISTING" | "NEW">("EXISTING");
  const [project, setProject] = useState(initialProject ?? "");
  const [projectName, setProjectName] = useState("");
  const [clientRef, setClientRef] = useState(NO_CLIENT);
  const [title, setTitle] = useState("");
  const [serviceType, setServiceType] = useState("");
  const [department, setDepartment] = useState("");
  const [owner, setOwner] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("MEDIUM");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const { data: projects } = useProjectOptions(open && mode === "EXISTING");
  const openProjects = useMemo(() => (projects ?? []).filter((p) => p.canRequestTasks && !p.isArchived && !["COMPLETED", "CANCELLED"].includes(p.status)), [projects]);
  const { data: clients } = useSWR<Paginated<ClientDTO>>(open && mode === "NEW" ? `/api/clients${qs({ pageSize: 100, sort: "name", status: "ACTIVE" })}` : null, fetcher, { revalidateOnFocus: false });
  const { data: services } = useSWR<ServiceTypeDTO[]>(open ? "/api/service-types" : null, fetcher);
  const { data: departments } = useTaskDepartmentOptions(open);
  // Existing project: its team in that department (plus the department's own staff). New project: the department's active staff.
  const { data: team, isLoading: teamLoading } = useProjectTeam(open && mode === "EXISTING" && project && department ? project : null, department, true);
  const { data: staff, isLoading: staffLoading } = useEmployeeOptions({ department, status: "ACTIVE" }, open && mode === "NEW" && !!department);
  const people = mode === "EXISTING"
    ? team?.map((m) => ({ id: m.id, name: m.name, email: m.email, employeeId: m.employeeId, subtitle: m.designation || humanize(m.projectRole) }))
    : staff?.map((e) => ({ id: e.id, name: e.name, email: e.email, employeeId: e.employeeId }));

  function pickService(type: string) {
    setServiceType(type);
    // The service's own department, when it names one and nothing is picked yet.
    const first = services?.find((s) => s.type === type)?.departments[0];
    if (first && !department) setDepartment(first.id);
  }

  async function submit() {
    setPending(true);
    setErrors({});
    try {
      const r = await api<{ taskId: string; taskNumber: string; projectId: string; projectCreated: boolean }>("/api/quick-work", {
        method: "POST",
        body: {
          projectMode: mode, project: mode === "EXISTING" ? project : "", projectName, clientRef: clientRef === NO_CLIENT ? "" : clientRef,
          title, serviceType, department, owner, dueDate, priority, description,
        },
      });
      toast.success(`${r.taskNumber} created${r.projectCreated ? " in a new project" : ""}`);
      await mutate((key) => typeof key === "string" && (key.startsWith("/api/tasks") || key.startsWith("/api/projects")));
      onOpenChange(false);
      router.push(`/tasks/${r.taskId}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrors(err.fieldErrors ?? {});
        toast.error(err.message);
      } else toast.error("Couldn't create the quick work");
    } finally {
      setPending(false);
    }
  }

  const ready = title.trim().length >= 2 && serviceType && department && (mode === "EXISTING" ? !!project : projectName.trim().length >= 3);

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Zap className="size-4 text-amber-500" /> Quick work</DialogTitle>
          <DialogDescription>A small one-off job. Is it for an existing project or a new one?</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Project">
          {([["EXISTING", "Existing project", "Add it to a project already running."], ["NEW", "New project", canCreateProject ? "Create a small project for it." : "Only a Project Manager can create projects."]] as const).map(([v, label, hint]) => {
            const disabled = v === "NEW" && !canCreateProject;
            return (
              <button key={v} type="button" role="radio" aria-checked={mode === v} disabled={disabled} onClick={() => { setMode(v); setOwner(null); setErrors({}); }}
                className={cn("rounded-lg border p-3 text-left transition hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50", mode === v && "border-primary ring-2 ring-primary/30")}>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {mode === "EXISTING" ? (
            <FormRow label="Project" htmlFor="qw-project" required error={errors.project} className="sm:col-span-2">
              <Select value={project} onValueChange={(v) => { setProject(v); setOwner(null); }}>
                <SelectTrigger id="qw-project" className="w-full"><SelectValue placeholder={projects ? "Pick a project" : "Loading projects…"} /></SelectTrigger>
                <SelectContent>{openProjects.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormRow>
          ) : (
            <>
              <FormRow label="New project name" htmlFor="qw-pname" required error={errors.projectName}>
                <Input id="qw-pname" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Diwali banner" />
              </FormRow>
              <FormRow label="Client" htmlFor="qw-client" error={errors.client ?? errors.clientRef}>
                <Select value={clientRef} onValueChange={setClientRef}>
                  <SelectTrigger id="qw-client" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CLIENT}>No client</SelectItem>
                    {clients?.items.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormRow>
            </>
          )}

          <FormRow label="What's the work?" htmlFor="qw-title" required error={errors.title} className="sm:col-span-2">
            <Input id="qw-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. 2 Instagram posts for the offer" />
          </FormRow>
          <FormRow label="Service" htmlFor="qw-service" required error={errors.serviceType}>
            <Select value={serviceType} onValueChange={pickService}>
              <SelectTrigger id="qw-service" className="w-full"><SelectValue placeholder="Pick a service" /></SelectTrigger>
              <SelectContent>{services?.map((s) => <SelectItem key={s.id} value={s.type}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Department" htmlFor="qw-dept" required error={errors.department}>
            <Select value={department} onValueChange={(v) => { setDepartment(v); setOwner(null); }}>
              <SelectTrigger id="qw-dept" className="w-full"><SelectValue placeholder="Who does it?" /></SelectTrigger>
              <SelectContent>{departments?.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Employee" htmlFor="qw-owner" error={errors.owner} description={department ? "Optional. Empty: the department head assigns it." : "Pick a department first."}>
            <EmployeePicker id="qw-owner" options={people} loading={mode === "EXISTING" ? teamLoading : staffLoading} value={owner} onChange={setOwner} allowClear disabled={!department || (mode === "EXISTING" && !project)} placeholder="Select employee" />
          </FormRow>
          <FormRow label="Due date" htmlFor="qw-due" error={errors.dueDate}>
            <Input id="qw-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </FormRow>
          <FormRow label="Priority" htmlFor="qw-priority">
            <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
              <SelectTrigger id="qw-priority" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{TASK_PRIORITIES.map((p) => <SelectItem key={p} value={p}>{humanize(p)}</SelectItem>)}</SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Notes" htmlFor="qw-notes" error={errors.description} className="sm:col-span-2">
            <Textarea id="qw-notes" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional details" />
          </FormRow>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !ready}>{pending ? <Spinner /> : null} Create quick work</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
