"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useEmployeeOptions } from "@/hooks/use-options";
import { api } from "@/lib/http";
import { handleFormError } from "@/lib/form";

const HEAD_ROLES = ["DEPARTMENT_HEAD", "TEAM_LEADER"];

/** Lets the Project Manager name the person who owns a department's work on this project. */
export function AssignHeadDialog({ projectId, target, onClose, onAssigned }: { projectId: string; target: { rowId: string; departmentId: string; name: string } | null; onClose: () => void; onAssigned: () => void }) {
  const [head, setHead] = useState("");
  const [busy, setBusy] = useState(false);
  const { data, isLoading, error } = useEmployeeOptions({ department: target?.departmentId ?? "", status: "ACTIVE" }, !!target);
  const people = (data ?? []).filter((p) => p.role && HEAD_ROLES.includes(p.role));

  async function save() {
    if (!target || !head) return;
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/departments/${target.rowId}`, { method: "POST", body: { action: "assign_head", head } });
      toast.success(`Department Head assigned for ${target.name}`);
      setHead(""); onAssigned(); onClose();
    } catch (err) { handleFormError(err); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign Department Head{target ? ` · ${target.name}` : ""}</DialogTitle>
          <DialogDescription>The Department Head owns this department&rsquo;s work on the project, writes the work plan and verifies the deliverables.</DialogDescription>
        </DialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">Could not load people.</p> : isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !people.length ? <p className="text-sm text-muted-foreground">No active Department Head or Team Leader belongs to this department. Add one under Employees first.</p> : (
          <Select value={head} onValueChange={setHead}>
            <SelectTrigger aria-label="Department Head" className="w-full"><SelectValue placeholder="Choose a person" /></SelectTrigger>
            <SelectContent>{people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name} · {p.employeeId}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !head} onClick={save}>{busy ? <Spinner /> : null} Assign</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
