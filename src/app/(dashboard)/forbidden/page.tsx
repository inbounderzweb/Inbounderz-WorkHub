import Link from "next/link";
import { ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/current-user";
import { homeHref } from "@/lib/modules";

export const metadata = { title: "Access denied" };

export default async function ForbiddenPage({ searchParams }: PageProps<"/forbidden">) {
  const user = await requireUser();
  const { reason } = await searchParams;
  const moduleOff = reason === "module";
  const home = homeHref(user.modules);
  return (
    <div className="flex flex-col items-center justify-center gap-4 rounded-lg bg-card shadow-card px-6 py-20 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-red-50 text-red-600">
        <ShieldX className="size-6" />
      </span>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">You don’t have access to this page</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          {moduleOff
            ? "This module isn’t enabled for your department. Ask a Super Admin if you need access."
            : "Your role doesn’t include permission for this area. If you think this is a mistake, contact a Super Admin."}
        </p>
      </div>
      <Button asChild>
        <Link href={home}>{home === "/dashboard" ? "Back to dashboard" : "Go to my home page"}</Link>
      </Button>
    </div>
  );
}
