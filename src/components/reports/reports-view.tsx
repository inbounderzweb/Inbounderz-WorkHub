"use client";

import useSWR from "swr";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetcher } from "@/lib/http";
import type { ReportOptionsDTO } from "@/types/report";
import { CostRatesTab } from "./cost-rates";
import { DelaysTab, DepartmentsTab, EstimatesTab, PeopleTab, ProjectsTab, SummaryTab, TimesheetTab, type TabProps } from "./report-tabs";
import { FilterBar, useReportFilters } from "./shared";

const TABS: { key: string; label: string; Comp: (p: TabProps) => React.ReactNode; dates?: boolean }[] = [
  { key: "summary", label: "Summary", Comp: SummaryTab },
  { key: "timesheet", label: "Timesheet", Comp: TimesheetTab },
  { key: "projects", label: "Projects", Comp: ProjectsTab },
  { key: "departments", label: "Departments", Comp: DepartmentsTab },
  { key: "people", label: "People", Comp: PeopleTab },
  { key: "estimates", label: "Estimates", Comp: EstimatesTab },
  { key: "delays", label: "Delays", Comp: DelaysTab, dates: false },
];

export function ReportsView() {
  const { filters, set, query } = useReportFilters();
  const { data: options, error, mutate } = useSWR<ReportOptionsDTO>("/api/reports/options", fetcher);
  const tabs = [...TABS, ...(options?.financials ? [{ key: "rates", label: "Cost rates", Comp: CostRatesTab }] : [])];
  const tab = tabs.find((t) => t.key === filters.tab) ?? tabs[0];
  const Comp = tab.Comp;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        description={options ? `Hours worked, project delivery, people and ${options.financials ? "costs" : "estimates"}. Covers: ${options.scopeLabel}.` : "Hours worked, project delivery, people and costs."}
      />
      <Tabs value={tab.key} onValueChange={(v) => set({ tab: v })}>
        <TabsList className="h-auto flex-wrap justify-start" aria-label="Report">
          {tabs.map((t) => <TabsTrigger key={t.key} value={t.key}>{t.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {tab.key !== "rates" ? <FilterBar options={options} filters={filters} set={set} /> : null}
      {error ? <ErrorState message={error.message} onRetry={() => mutate()} /> : !options ? <Skeleton className="h-96" /> : <Comp options={options} filters={filters} set={set} query={query} />}
    </div>
  );
}
