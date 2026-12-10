import type { Metadata } from "next";
import { PychardDashboard } from "@/components/pychard/dashboard";

export const metadata: Metadata = { title: "Pychard 3D" };

export default function PychardPage() {
  return <PychardDashboard />;
}
