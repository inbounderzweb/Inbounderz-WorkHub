"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_JOB_ROLES, MAX_JOB_ROLE_NAME } from "@/lib/constants";

/** Editable list of job roles: rename in place, delete, or add a new one. */
export function JobRolesInput({ id, value, onChange }: { id: string; value: string[]; onChange: (roles: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const full = value.length >= MAX_JOB_ROLES;

  function add() {
    const name = draft.trim();
    if (!name || full) return;
    if (!value.some((r) => r.toLowerCase() === name.toLowerCase())) onChange([...value, name]);
    setDraft("");
  }

  return (
    <div className="space-y-2">
      {value.length ? (
        <ul className="max-h-56 space-y-2 overflow-y-auto p-0.5">
          {value.map((role, i) => (
            <li key={i} className="flex gap-2">
              <Input aria-label={`Job role ${i + 1}`} value={role} maxLength={MAX_JOB_ROLE_NAME} onChange={(ev) => onChange(value.map((r, j) => (j === i ? ev.target.value : r)))} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Delete ${role}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Input
          id={id}
          placeholder="Add a job role"
          value={draft}
          maxLength={MAX_JOB_ROLE_NAME}
          disabled={full}
          onChange={(ev) => setDraft(ev.target.value)}
          // Adds on blur too, so a typed role isn't lost when saving.
          onBlur={add}
          onKeyDown={(ev) => {
            if (ev.key !== "Enter") return;
            ev.preventDefault();
            add();
          }}
        />
        <Button type="button" variant="outline" onClick={add} disabled={full || !draft.trim()}>
          <Plus /> Add
        </Button>
      </div>
    </div>
  );
}
