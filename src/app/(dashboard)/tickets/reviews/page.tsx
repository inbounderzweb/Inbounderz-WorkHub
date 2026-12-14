import type { Metadata } from "next";
import { requireModulePermission } from "@/lib/auth/current-user";
import { ReviewQueue } from "@/components/tickets/review-queue";

export const metadata: Metadata = { title: "Review queue" };

export default async function ReviewQueuePage() {
  await requireModulePermission("tickets", "ticket:create");
  return <ReviewQueue />;
}
