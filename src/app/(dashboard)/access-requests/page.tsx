import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/current-user";
import { AccessRequestsView } from "@/components/access/access-requests-view";

export const metadata: Metadata = { title: "Access requests" };

export default async function AccessRequestsPage() {
  await requirePermission("access:approve");
  return <AccessRequestsView />;
}
