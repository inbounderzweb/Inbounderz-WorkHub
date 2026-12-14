import "server-only";
import { redirect } from "next/navigation";
import { requireModule } from "@/lib/auth/current-user";
import { hasPermission } from "@/lib/permissions";

/** Reports open with any report permission; the API then limits what each person sees. */
export async function requireReports() {
  const user = await requireModule("reports");
  if (!(["report:company", "report:project", "report:department"] as const).some((p) => hasPermission(user, p))) redirect("/forbidden");
  return user;
}
