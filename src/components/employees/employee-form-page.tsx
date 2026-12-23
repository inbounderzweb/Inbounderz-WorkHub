"use client";

import { useSearchParams } from "next/navigation";
import { useSWRConfig } from "swr";
import { FormRoute, RecordForm } from "@/components/shared/form-route";
import type { EmployeeDetailDTO } from "@/types/dto";
import { EmployeeFormDialog } from "./employee-form-dialog";

const refresh = (k: unknown) => typeof k === "string" && (k.startsWith("/api/employees") || k.startsWith("/api/departments"));

/** `?department=` preselects the department. */
export function NewEmployeePage() {
  const q = useSearchParams();
  const { mutate } = useSWRConfig();
  const department = q.get("department");
  const departmentId = department && /^[a-f\d]{24}$/i.test(department) ? department : null;
  return (
    <FormRoute fallback="/employees" draftId={`employee:new:${departmentId ?? ""}`} render={({ onOpenChange, saved }) => (
      <EmployeeFormDialog open onOpenChange={onOpenChange} defaultDepartmentId={departmentId} onSaved={(e) => { void mutate(refresh); saved(`/employees/${e.id}`); }} />
    )} />
  );
}

export function EditEmployeePage({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  return (
    <RecordForm<EmployeeDetailDTO> url={`/api/employees/${id}`} title="employee" canEdit={(e) => !!e.can?.edit}>
      {(employee) => (
        <FormRoute fallback={`/employees/${id}`} draftId={`employee:${id}`} draftVersion={employee.updatedAt} render={({ onOpenChange, saved }) => (
          <EmployeeFormDialog open onOpenChange={onOpenChange} employee={employee} onSaved={() => { void mutate(refresh); saved(); }} />
        )} />
      )}
    </RecordForm>
  );
}
