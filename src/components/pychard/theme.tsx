"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

/** Pychard's own light/dark mode. Kept in a cookie so the server renders the right mode with no flash. */
export const PYCHARD_THEME_COOKIE = "pychard-theme";
export type PychardTheme = "dark" | "light";

const ThemeContext = createContext<{ theme: PychardTheme; setTheme: (t: PychardTheme) => void } | null>(null);

export function PychardThemeShell({ initial, className, children }: { initial: PychardTheme; className?: string; children: React.ReactNode }) {
  const [theme, set] = useState<PychardTheme>(initial);
  const [animating, setAnimating] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setTheme = useCallback((t: PychardTheme) => {
    set(t);
    document.cookie = `${PYCHARD_THEME_COOKIE}=${t}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    // Colours fade only while switching, so hovers and loading stay instant otherwise.
    setAnimating(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setAnimating(false), 320);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      <div className={cn("pychard pychard-page", theme === "dark" ? "dark" : "py-light", animating && "py-theme-anim", className)} data-pychard-theme={theme}>
        {children}
      </div>
    </ThemeContext.Provider>
  );
}

export function usePychardTheme() {
  return useContext(ThemeContext) ?? { theme: "dark" as PychardTheme, setTheme: () => {} };
}

/** Light / dark switch, shown in each Pychard header. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = usePychardTheme();
  const options = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
  ] as const;
  return (
    <div role="radiogroup" aria-label="Colour mode" className={cn("inline-flex h-9 items-center gap-0.5 rounded-lg border border-border p-0.5", className)}>
      {options.map((o) => {
        const on = theme === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setTheme(o.value)}
            title={`${o.label} mode`}
            className={cn("inline-flex h-full items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors", on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground")}
          >
            <o.icon className="size-3.5" />
            <span className="hidden sm:inline">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
