import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { ProjectsView } from "@/components/projects/projects-view";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage() {
  await requireModulePermission("projects", "project:read");
  return <ProjectsView />;
}
