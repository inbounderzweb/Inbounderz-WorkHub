import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { JobRolesView } from "@/components/job-roles/job-roles-view";

export const metadata: Metadata = { title: "Job Roles" };

export default async function JobRolesPage() {
  await requireModulePermission("job-roles", "department:update");
  return <JobRolesView />;
}
