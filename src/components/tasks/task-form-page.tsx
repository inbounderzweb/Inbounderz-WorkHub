"use client";

import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { FormRoute, RecordForm } from "@/components/shared/form-route";
import { fetcher } from "@/lib/http";
import type { TaskDetailDTO } from "@/types/dto";
import { TaskFormDialog } from "./task-form-dialog";

const refresh = (k: unknown) => typeof k === "string" && (k.startsWith("/api/tasks") || k.startsWith("/api/projects"));
const objectId = (v: string | null) => (v && /^[a-f\d]{24}$/i.test(v) ? v : undefined);

/** `?project=` and `?department=` preselect them; `?parent=` makes it a subtask of that task. */
export function NewTaskPage() {
  const q = useSearchParams();
  const { mutate } = useSWRConfig();
  const projectId = objectId(q.get("project"));
  const departmentId = objectId(q.get("department"));
  const parentId = objectId(q.get("parent"));
  const { data: parentTask, error } = useSWR<TaskDetailDTO>(parentId ? `/api/tasks/${parentId}` : null, fetcher, { revalidateOnFocus: false });
  if (parentId && !parentTask && !error) return null;
  const parent = parentTask ? { id: parentTask.id, taskNumber: parentTask.taskNumber, title: parentTask.title } : undefined;
  return (
    <FormRoute
      fallback={parent ? `/tasks/${parent.id}` : projectId ? `/projects/${projectId}` : "/tasks"}
      draftId={`task:new:${parentId ?? projectId ?? ""}`}
      render={({ onOpenChange, saved }) => (
        <TaskFormDialog
          open onOpenChange={onOpenChange}
          projectId={parentTask?.project?.id ?? projectId} departmentId={parentTask?.department?.id ?? departmentId} parent={parent}
          onSaved={(id) => { void mutate(refresh); saved(parent ? `/tasks/${parent.id}` : `/tasks/${id}`); }}
        />
      )}
    />
  );
}

export function EditTaskPage({ id }: { id: string }) {
  const { mutate } = useSWRConfig();
  return (
    <RecordForm<TaskDetailDTO> url={`/api/tasks/${id}`} title="task" canEdit={(t) => t.can.edit}>
      {(task) => (
        <FormRoute fallback={`/tasks/${id}`} draftId={`task:${id}`} draftVersion={task.updatedAt} render={({ onOpenChange, saved }) => (
          <TaskFormDialog open onOpenChange={onOpenChange} task={task} onSaved={() => { void mutate(refresh); saved(); }} />
        )} />
      )}
    </RecordForm>
  );
}
