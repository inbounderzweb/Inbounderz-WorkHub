"use client";

import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { BadgeCheck, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { CardGridSkeleton } from "@/components/shared/skeletons";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { MAX_JOB_ROLES, MAX_JOB_ROLE_NAME } from "@/lib/constants";
import { api, fetcher } from "@/lib/http";
import type { DepartmentOptionDTO } from "@/types/dto";

export function JobRolesView() {
  const { data, error, isLoading, mutate } = useSWR<DepartmentOptionDTO[]>("/api/departments?all=1", fetcher);

  return (
    <div className="space-y-5">
      <PageHeader title="Job Roles" description="The roles in each department, offered when adding or editing an employee." />
      {error ? (
        <div className="rounded-xl border bg-card">
          <ErrorState message={error.message} onRetry={() => mutate()} />
        </div>
      ) : isLoading || !data ? (
        <CardGridSkeleton />
      ) : !data.length ? (
        <div className="rounded-xl border border-dashed bg-card">
          <EmptyState
            icon={BadgeCheck}
            title="No departments yet"
            description="Create a department first, then add its job roles here."
            action={
              <Button size="sm" asChild>
                <Link href="/departments">Go to Departments</Link>
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {data.map((d) => (
            <DepartmentRoles key={d.id} department={d} onSaved={() => mutate()} />
          ))}
        </div>
      )}
    </div>
  );
}

function DepartmentRoles({ department, onSaved }: { department: DepartmentOptionDTO; onSaved: () => Promise<unknown> }) {
  const roles = department.jobRoles ?? [];
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ from: string; value: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const full = roles.length >= MAX_JOB_ROLES;

  async function save(jobRoles: string[], message: string) {
    setSaving(true);
    try {
      await api(`/api/departments/${department.id}`, { method: "PATCH", body: { jobRoles } });
      await onSaved();
      toast.success(message);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the job role");
      return false;
    } finally {
      setSaving(false);
    }
  }

  const exists = (name: string, except?: string) => roles.some((r) => r !== except && r.toLowerCase() === name.toLowerCase());

  async function add(event: React.FormEvent) {
    event.preventDefault();
    const name = draft.trim();
    if (!name) return;
    if (exists(name)) return void toast.error(`${name} is already listed`);
    if (await save([...roles, name], `${name} added`)) setDraft("");
  }

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const name = editing.value.trim();
    if (!name) return;
    if (name === editing.from) return setEditing(null);
    if (exists(name, editing.from)) return void toast.error(`${name} is already listed`);
    if (await save(roles.map((r) => (r === editing.from ? name : r)), "Job role updated")) setEditing(null);
  }

  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs" aria-label={department.name}>
      <div className="h-1" style={{ backgroundColor: department.color }} />
      <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate font-semibold">
            <Link href={`/departments/${department.id}`} className="hover:text-primary">{department.name}</Link>
          </h2>
          <p className="text-xs text-muted-foreground">
            {roles.length} job role{roles.length === 1 ? "" : "s"}
            {department.status === "ARCHIVED" ? " · Archived" : ""}
          </p>
        </div>
        {saving ? <Spinner /> : null}
      </header>

      {roles.length ? (
        <ul className="divide-y">
          {roles.map((role) => (
            <li key={role} className="flex min-h-11 items-center gap-2 px-4 py-1.5">
              {editing?.from === role ? (
                <form onSubmit={rename} className="flex flex-1 gap-2">
                  <Input autoFocus aria-label={`Rename ${role}`} value={editing.value} maxLength={MAX_JOB_ROLE_NAME} onChange={(e) => setEditing({ from: role, value: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setEditing(null)} />
                  <Button type="submit" variant="ghost" size="icon-sm" aria-label="Save name" disabled={saving || !editing.value.trim()}>
                    <Check />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel rename" onClick={() => setEditing(null)}>
                    <X />
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-sm">{role}</span>
                  <Button variant="ghost" size="icon-sm" aria-label={`Rename ${role}`} disabled={saving} onClick={() => setEditing({ from: role, value: role })}>
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Delete ${role}`} disabled={saving} onClick={() => setDeleting(role)}>
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">No job roles added</p>
      )}

      <form onSubmit={add} className="flex gap-2 border-t p-3">
        <Input aria-label={`New job role in ${department.name}`} placeholder={full ? `Limit of ${MAX_JOB_ROLES} reached` : "Add a job role"} value={draft} maxLength={MAX_JOB_ROLE_NAME} disabled={full} onChange={(e) => setDraft(e.target.value)} />
        <Button type="submit" variant="outline" disabled={saving || full || !draft.trim()}>
          <Plus /> Add
        </Button>
      </form>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete job role?"
        description={`${deleting} will be removed from ${department.name}. Employees who already have it as their designation keep it.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => save(roles.filter((r) => r !== deleting), "Job role deleted")}
      />
    </section>
  );
}
