import type { Metadata } from "next";
import { Suspense } from "react";
import { ProjectReportView } from "@/components/reports/project-report";
import { requireReports } from "../../access";

export const metadata: Metadata = { title: "Project report" };

export default async function ProjectReportPage({ params }: PageProps<"/reports/projects/[id]">) {
  await requireReports();
  const { id } = await params;
  return <Suspense><ProjectReportView id={id} /></Suspense>;
}
