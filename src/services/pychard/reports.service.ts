import "server-only";
import type { z } from "zod";
import { format } from "date-fns";
import { OPEN_TASK_STATUSES } from "@/lib/constants";
import type { pychardReportSchema } from "@/lib/validations/pychard";
import { Milestone, Task } from "@/models";
import { USER_REF_FIELDS } from "../mappers";
import { pychardActivity } from "./activity.service";
import { pychardDepartment, pychardOverview } from "./analytics.service";
import { filteredProjectIds, rangeOf, requireCan, type PychardScope } from "./scope";
import { pychardTime } from "./time.service";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Shared with the Reports section; re-exported here for existing callers.
import { csvCell } from "@/lib/csv";
export { csvCell };

const csv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const day = (v: unknown) => (v ? format(new Date(v as string), "yyyy-MM-dd") : "");

/** Builds a report as CSV. Each type re-uses the screen's own service, so a report shows what the screen shows. */
export async function pychardReport(scope: PychardScope, q: z.output<typeof pychardReportSchema>): Promise<{ filename: string; body: string }> {
  requireCan(scope, "reports", "You can't export Pychard reports");
  const range = rangeOf(q);
  const stamp = `${range.label.from}_to_${range.label.to}`;

  switch (q.type) {
    case "projects": {
      const o = await pychardOverview(scope, q);
      const header = ["Code", "Project", "Status", "Health", "Reasons", "Manager", "Start", "Deadline", "Progress %", "Tasks", "Completed", "Overdue", "Blocked", ...(scope.can.financials ? ["Budget", "Currency"] : [])];
      return { filename: `pychard-projects_${stamp}.csv`, body: csv(header, o.projects.map((p) => [
        p.code, p.name, p.status, p.health, p.reasons.join("; "), p.manager?.name ?? "", day(p.startDate), day(p.endDate),
        p.progress.percent, p.progress.total, p.progress.completed, p.progress.overdue, p.progress.blocked,
        ...(scope.can.financials ? [p.budget ?? "", p.currency] : []),
      ])) };
    }
    case "departments": {
      const o = await pychardOverview(scope, q);
      return { filename: `pychard-departments_${stamp}.csv`, body: csv(
        ["Department", "Tasks", "Completed", "In progress", "Pending", "Blocked", "Overdue", "Progress %", `Completed ${range.label.from} to ${range.label.to}`, "People with tasks"],
        o.departments.map((d) => [d.name, d.progress.total, d.progress.completed, d.progress.inProgress, d.progress.pending, d.progress.blocked, d.progress.overdue, d.progress.percent, d.completedInRange, d.people]),
      ) };
    }
    case "contributions": {
      requireCan(scope, "contributions", "You can't view other people's contributions");
      const o = await pychardOverview(scope, q);
      const rows: unknown[][] = [];
      for (const d of o.departments) {
        const detail = await pychardDepartment(scope, d.id, q);
        for (const p of detail.people) rows.push([d.name, p.user.name, p.user.email, p.open, p.overdue, p.completedInRange, p.withDueDate, p.onTime]);
      }
      return { filename: `pychard-contributions_${stamp}.csv`, body: csv(
        ["Department", "Employee", "Email", "Open tasks", "Overdue now", "Completed in range", "Completed with a due date", "Completed on time"], rows,
      ) };
    }
    case "time": {
      // One file, one section per grouping, so a spreadsheet can filter on the first column.
      const t = await pychardTime(scope, { ...q, period: "range" });
      const h = (s: number) => Math.round((s / 3600) * 100) / 100;
      const rows: unknown[][] = [
        ["Total", "All work", h(t.totalSeconds), t.people, ""],
        ["Work type", "One-time tasks", h(t.byKind.oneTime), "", ""],
        ["Work type", "Monthly recurring tasks", h(t.byKind.monthly), "", ""],
        ["Work type", "Quick work", h(t.byKind.quick), "", ""],
        ["Work type", "Tickets", h(t.byKind.tickets), "", ""],
        ...t.byProject.map((p) => ["Project", `${p.code} · ${p.name}`, h(p.seconds), p.people, p.client ?? ""]),
        ...t.byDepartment.map((d) => ["Department", d.name, h(d.seconds), d.people, ""]),
        ...t.byClient.map((c) => ["Client", c.name, h(c.seconds), "", `${c.projects} project(s)`]),
        ...t.byEmployee.map((e) => ["Employee", e.user.name, h(e.seconds), "", e.department ?? ""]),
        ...(t.othersSeconds ? [["Employee", "Other people", h(t.othersSeconds), "", ""]] : []),
      ];
      return { filename: `pychard-time-spent_${stamp}.csv`, body: csv(["Grouping", "Name", "Hours", "People", "Detail"], rows) };
    }
    case "delayed": {
      const ids = await filteredProjectIds(scope, q);
      const now = new Date();
      const tasks: any[] = await Task.find({ project: { $in: ids }, status: { $in: OPEN_TASK_STATUSES }, $or: [{ dueDate: { $lt: now } }, { "blocker.isBlocked": true }] })
        .sort({ dueDate: 1 }).limit(5000).populate("project", "code name").populate("owner", USER_REF_FIELDS).populate("department", "name").lean();
      return { filename: `pychard-delayed-tasks_${stamp}.csv`, body: csv(
        ["Task", "Title", "Project", "Department", "Owner", "Status", "Due", "Days late", "Blocked", "Blocker reason"],
        tasks.map((t) => [t.taskNumber, t.title, t.project?.name ?? "", t.department?.name ?? "", t.owner?.name ?? "", t.status, day(t.dueDate),
          t.dueDate && t.dueDate < now ? Math.floor((now.getTime() - t.dueDate.getTime()) / 86_400_000) : "", t.blocker?.isBlocked ? "Yes" : "No", t.blocker?.isBlocked ? t.blocker.reason : ""]),
      ) };
    }
    case "milestones": {
      const ids = await filteredProjectIds(scope, q);
      const ms: any[] = await Milestone.find({ project: { $in: ids } }).sort({ dueDate: 1 }).limit(5000).populate("project", "code name").lean();
      return { filename: `pychard-milestones_${stamp}.csv`, body: csv(
        ["Project", "Milestone", "Status", "Due", "Completed"],
        ms.map((m) => [m.project?.name ?? "", m.title, m.status, day(m.dueDate), day(m.completedAt)]),
      ) };
    }
    case "activity": {
      const rows: unknown[][] = [];
      for (let page = 1; page <= 50; page++) {
        const p = await pychardActivity(scope, { project: q.project, department: q.department, kind: "all", from: q.from, to: q.to, page, pageSize: 50 });
        for (const a of p.items) rows.push([a.createdAt, a.actor?.name ?? "", a.project?.name ?? "", a.department?.name ?? "", a.action, a.description, a.entity.label]);
        if (page >= p.totalPages) break;
      }
      return { filename: `pychard-activity_${stamp}.csv`, body: csv(["When", "Who", "Project", "Department", "Event", "Description", "Item"], rows) };
    }
  }
}

