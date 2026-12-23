"use client";

import { useSWRConfig } from "swr";
import { FormRoute, RecordForm } from "@/components/shared/form-route";
import type { ProjectDetailDTO } from "@/types/dto";
import { ProjectFormDialog } from "./project-form-dialog";

const refresh = (k: unknown) => typeof k === "string" && k.startsWith("/api/projects");

export function NewProjectPage() {
  const { mutate } = useSWRConfig();
  return (
    <FormRoute fallback="/projects" draftId="project:new" render={({ onOpenChange, saved }) => (
      <ProjectFormDialog open onOpenChange={onOpenChange} onSaved={(p) => { void mutate(refresh); saved(`/projects/${p.id}`); }} />
    )} />
  );
}

export function EditProjectPage({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  return (
    <RecordForm<ProjectDetailDTO> url={`/api/projects/${id}`} title="project" canEdit={(p) => p.can.edit}>
      {(project) => (
        <FormRoute fallback={`/projects/${id}`} draftId={`project:${id}`} draftVersion={project.updatedAt} render={({ onOpenChange, saved }) => (
          <ProjectFormDialog open onOpenChange={onOpenChange} project={project} onSaved={() => { void mutate(refresh); saved(); }} />
        )} />
      )}
    </RecordForm>
  );
}
