import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/current-user";
import { JobRolesView } from "@/components/job-roles/job-roles-view";

export const metadata: Metadata = { title: "Job Roles" };

export default async function JobRolesPage() {
  await requirePermission("department:update");
  return <JobRolesView />;
}
