import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportsView } from "@/components/reports/reports-view";
import { requireReports } from "./access";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage() {
  await requireReports();
  return <Suspense><ReportsView /></Suspense>;
}
