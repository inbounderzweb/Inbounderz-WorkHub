"use client";

import { useMemo } from "react";
import useSWR from "swr";
import { EmployeePicker, type PickerOption } from "@/components/shared/employee-picker";
import { fetcher, qs } from "@/lib/http";
import type { ReviewerOptionDTO } from "@/types/dto";

/**
 * Searchable reviewer dropdown (name, photo, designation and department). Options come from the server,
 * which already limits them to eligible, active people. `excludeId` hides the assignee: nobody reviews their own work.
 */
export function ReviewerPicker({
  ticketId,
  value,
  onChange,
  excludeId,
  disabled,
  id,
  invalid,
  allowClear = true,
  placeholder = "Select a reviewer",
}: {
  ticketId: string;
  value: string | null;
  onChange: (value: string | null) => void;
  excludeId?: string | null;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
  allowClear?: boolean;
  placeholder?: string;
}) {
  const { data, isLoading, error } = useSWR<ReviewerOptionDTO[]>(`/api/tickets/reviewers${qs({ ticket: ticketId })}`, fetcher);
  const options = useMemo<PickerOption[]>(
    () =>
      (data ?? [])
        .filter((p) => p.id !== excludeId)
        .map((p) => ({
          id: p.id,
          name: p.name,
          email: p.email,
          employeeId: p.employeeId,
          avatarUrl: p.avatarUrl,
          subtitle: [p.designation || p.employeeId, p.department].filter(Boolean).join(" · "),
        })),
    [data, excludeId]
  );
  return (
    <>
      <EmployeePicker
        id={id}
        options={options}
        loading={isLoading}
        value={value}
        onChange={onChange}
        allowClear={allowClear}
        disabled={disabled}
        invalid={invalid}
        placeholder={placeholder}
        emptyText="No eligible reviewers found."
      />
      {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error.message}</p> : null}
    </>
  );
}

/**
 * Extra reviewers. Everyone listed here, plus the main reviewer, must approve before the ticket closes.
 * Each pick is added to the list; the picker itself stays empty so another person can be added.
 */
export function CoReviewerPicker({
  ticketId,
  value,
  onChange,
  excludeIds = [],
  disabled,
}: {
  ticketId: string;
  value: string[];
  onChange: (ids: string[]) => void;
  excludeIds?: (string | null | undefined)[];
  disabled?: boolean;
}) {
  const { data } = useSWR<ReviewerOptionDTO[]>(`/api/tickets/reviewers${qs({ ticket: ticketId })}`, fetcher);
  const name = (id: string) => data?.find((p) => p.id === id)?.name ?? "Reviewer";
  const blocked = new Set([...value, ...excludeIds.filter((x): x is string => !!x)]);
  return (
    <div className="space-y-2">
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((id) => (
            <li key={id} className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pl-2.5 pr-1 text-xs font-medium">
              {name(id)}
              <button type="button" aria-label={`Remove ${name(id)}`} disabled={disabled} className="rounded-full px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => onChange(value.filter((v) => v !== id))}>×</button>
            </li>
          ))}
        </ul>
      ) : null}
      <ReviewerPickerFiltered ticketId={ticketId} blocked={blocked} disabled={disabled} onPick={(id) => onChange([...value, id])} />
    </div>
  );
}

function ReviewerPickerFiltered({ ticketId, blocked, onPick, disabled }: { ticketId: string; blocked: Set<string>; onPick: (id: string) => void; disabled?: boolean }) {
  const { data, isLoading } = useSWR<ReviewerOptionDTO[]>(`/api/tickets/reviewers${qs({ ticket: ticketId })}`, fetcher);
  const options = useMemo<PickerOption[]>(
    () =>
      (data ?? [])
        .filter((p) => !blocked.has(p.id))
        .map((p) => ({ id: p.id, name: p.name, email: p.email, employeeId: p.employeeId, avatarUrl: p.avatarUrl, subtitle: [p.designation || p.employeeId, p.department].filter(Boolean).join(" · ") })),
    [data, blocked]
  );
  return (
    <EmployeePicker options={options} loading={isLoading} value={null} onChange={(id) => { if (id) onPick(id); }} allowClear={false} disabled={disabled} placeholder="Add another reviewer" emptyText="No more eligible reviewers." />
  );
}
