import type { Metadata } from "next";
import { requireModule } from "@/lib/auth/current-user";
import { NotificationsView } from "@/components/notifications/notifications-view";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  await requireModule("notifications");
  return <NotificationsView />;
}
