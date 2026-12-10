import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/current-user";
import { SettingsView } from "@/components/settings/settings-view";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  await requirePermission("settings:manage");
  const { tab } = await searchParams;
  return <SettingsView initialTab={tab === "access" || tab === "audit" || tab === "services" ? tab : "roles"} />;
}
