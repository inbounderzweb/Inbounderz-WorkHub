import type { Metadata } from "next";
import { HolidaysView } from "@/components/holidays/holidays-view";

export const metadata: Metadata = { title: "Holiday calendar" };

/** Everyone signed in can see the holiday calendar; changes need settings:manage (checked by the API). */
export default function HolidaysPage() {
  return <HolidaysView />;
}
