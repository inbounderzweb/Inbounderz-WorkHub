import "./pychard.css";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { PYCHARD_THEME_COOKIE, PychardThemeShell } from "@/components/pychard/theme";
import { requireModulePermission } from "@/lib/auth/current-user";
import { PYCHARD_ENABLED } from "@/lib/features";

/**
 * Every Pychard screen: checks access on the server (module + permission), then renders inside the
 * scoped Pychard theme, in the light or dark mode the person last picked (dark by default). The data itself
 * is authorised again by each API call.
 */
export default async function PychardLayout({ children }: LayoutProps<"/pychard">) {
  // Hidden, not removed: see lib/features.ts.
  if (!PYCHARD_ENABLED) notFound();
  await requireModulePermission("pychard", "pychard:view");
  const theme = (await cookies()).get(PYCHARD_THEME_COOKIE)?.value === "light" ? "light" : "dark";
  return (
    <PychardThemeShell initial={theme} className="-mx-4 -my-6 min-h-[calc(100dvh-4rem)] px-4 py-6 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      {children}
    </PychardThemeShell>
  );
}
