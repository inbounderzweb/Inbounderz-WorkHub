"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { EmployeePicker } from "@/components/shared/employee-picker";
import { FormRow } from "@/components/shared/form-row";
import { useCan, useCurrentUser } from "@/components/providers/user-provider";
import { CONTENT_PLATFORMS, CONTENT_STATUSES, CONTENT_STATUS_LABELS, PLATFORM_LABELS, REMIND_OPTIONS, shiftDay, type ContentPlatform, type ContentStatus } from "@/lib/content-calendar";
import { api, ApiClientError } from "@/lib/http";
import { formatDay } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { ContentItemDTO, ProjectCalendarDTO } from "@/types/content-calendar";
import type { PostForTicket } from "./post-ticket-dialog";

const SELECT = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/** Add or edit one post. Mounted only while open, so its fields always start from the current post. */
export function ContentPostDialog({ projectId, post, date, people, onClose, onSaved }: { projectId: string; post: ContentItemDTO | null; date: string; people: ProjectCalendarDTO["people"]; onClose: () => void; onSaved: (raiseTicketFor?: PostForTicket) => void }) {
  const me = useCurrentUser();
  const canRaiseTicket = useCan("ticket:create");
  const [raiseTicket, setRaiseTicket] = useState(false);
  const [form, setForm] = useState(() => ({
    title: post?.title ?? "",
    date: post?.date ?? date,
    time: post?.time ?? "",
    platforms: post?.platforms ?? (["INSTAGRAM"] as ContentPlatform[]),
    people: post?.people.map((p) => p.id) ?? (people.some((p) => p.id === me.id) ? [me.id] : []),
    remindDaysBefore: post?.remindDaysBefore ?? 1,
    status: post?.status ?? ("PLANNED" as ContentStatus),
    notes: post?.notes ?? "",
    important: post?.important ?? false,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  // People already on the post stay selectable even if they have since left the project.
  const options = [...people, ...(post?.people ?? []).filter((p) => !people.some((o) => o.id === p.id)).map((p) => ({ id: p.id, name: p.name, email: p.email, employeeId: "" }))];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const saved = await api<{ id?: string }>(`/api/projects/${projectId}/calendar${post ? `/${post.id}` : ""}`, { method: post ? "PATCH" : "POST", body: form });
      toast.success(post ? "Post updated" : "Post added to the calendar");
      onClose();
      onSaved(raiseTicket && saved?.id ? { id: saved.id, title: form.title, notes: form.notes, date: form.date } : undefined);
    } catch (err) {
      if (err instanceof ApiClientError) setErrors(err.fieldErrors ?? {});
      toast.error(err instanceof ApiClientError ? err.message : "Couldn't save the post");
    } finally {
      setBusy(false);
    }
  }

  const remindFrom = form.date && form.remindDaysBefore ? formatDay(shiftDay(form.date, -form.remindDaysBefore), "d MMM") : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{post ? "Edit post" : "Add post"}</DialogTitle>
          <DialogDescription>Everyone you mention gets a reminder when they open WorkHub.</DialogDescription>
        </DialogHeader>
        <form id="post-form" onSubmit={save} className="space-y-4" noValidate>
          <FormRow label="What's being posted" htmlFor="post-title" required error={errors.title}>
            <Input id="post-title" value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Christmas offer poster" maxLength={150} autoFocus />
          </FormRow>
          <label className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
            <Checkbox checked={form.important} onCheckedChange={(v) => set("important", v === true)} />
            <span className="font-medium">Mark as important</span>
            <span className="text-xs text-muted-foreground">Shows a red badge to everyone mentioned</span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <FormRow label="Post date" htmlFor="post-date" required error={errors.date}>
              <Input id="post-date" type="date" value={form.date} onChange={(e) => set("date", e.target.value)} />
            </FormRow>
            <FormRow label="Time (optional)" htmlFor="post-time" error={errors.time}>
              <Input id="post-time" type="time" value={form.time} onChange={(e) => set("time", e.target.value)} />
            </FormRow>
          </div>
          <FormRow label="Platforms" htmlFor="post-platforms">
            <div id="post-platforms" className="flex flex-wrap gap-1.5">
              {CONTENT_PLATFORMS.map((p) => {
                const on = form.platforms.includes(p);
                return (
                  <button key={p} type="button" aria-pressed={on} onClick={() => set("platforms", on ? form.platforms.filter((x) => x !== p) : [...form.platforms, p])}
                    className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                    {PLATFORM_LABELS[p]}
                  </button>
                );
              })}
            </div>
          </FormRow>
          <FormRow label="Mention people" htmlFor="post-people" required error={errors.people}>
            <EmployeePicker id="post-people" multiple value={form.people} onChange={(v) => set("people", v)}
              options={options.map((p) => ({ ...p, subtitle: p.id === me.id ? "You" : p.email }))} placeholder="Select one or more people" emptyText="Add people to the project team first." />
          </FormRow>
          <FormRow label="Remind them" htmlFor="post-remind">
            <select id="post-remind" className={SELECT} value={form.remindDaysBefore} onChange={(e) => set("remindDaysBefore", Number(e.target.value))}>
              {REMIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {form.date ? <p className="mt-1 text-xs text-muted-foreground">Reminders on {remindFrom ? `${remindFrom} and ` : ""}{formatDay(form.date, "d MMM")}.</p> : null}
          </FormRow>
          {post ? (
            <FormRow label="Status" htmlFor="post-status">
              <select id="post-status" className={SELECT} value={form.status} onChange={(e) => set("status", e.target.value as ContentStatus)}>
                {CONTENT_STATUSES.map((s) => <option key={s} value={s}>{CONTENT_STATUS_LABELS[s]}</option>)}
              </select>
            </FormRow>
          ) : null}
          <FormRow label="Notes" htmlFor="post-notes">
            <Textarea id="post-notes" rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Caption, hashtags, design link…" maxLength={2000} />
          </FormRow>
          {!post && canRaiseTicket ? (
            <label className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
              <Checkbox checked={raiseTicket} onCheckedChange={(v) => setRaiseTicket(v === true)} />
              <span className="font-medium">Raise a ticket for this post</span>
              <span className="text-xs text-muted-foreground">So a Project Manager can assign someone to make it</span>
            </label>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="post-form" disabled={busy}>{busy ? <Spinner /> : null} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
