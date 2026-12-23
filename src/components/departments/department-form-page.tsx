"use client";

import { useSWRConfig } from "swr";
import { FormRoute, RecordForm } from "@/components/shared/form-route";
import type { DepartmentDetailDTO } from "@/types/dto";
import { DepartmentFormDialog } from "./department-form-dialog";

const refresh = (k: unknown) => typeof k === "string" && k.startsWith("/api/departments");

export function NewDepartmentPage() {
  const { mutate } = useSWRConfig();
  return (
    <FormRoute fallback="/departments" draftId="department:new" render={({ onOpenChange, saved }) => (
      <DepartmentFormDialog open onOpenChange={onOpenChange} onSaved={(d) => { void mutate(refresh); saved(`/departments/${d.id}`); }} />
    )} />
  );
}

export function EditDepartmentPage({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  return (
    <RecordForm<DepartmentDetailDTO> url={`/api/departments/${id}`} title="department" canEdit={(d) => d.can.edit}>
      {(department) => (
        <FormRoute fallback={`/departments/${id}`} draftId={`department:${id}`} draftVersion={department.updatedAt} render={({ onOpenChange, saved }) => (
          <DepartmentFormDialog open onOpenChange={onOpenChange} department={department} onSaved={() => { void mutate(refresh); saved(); }} />
        )} />
      )}
    </RecordForm>
  );
}
