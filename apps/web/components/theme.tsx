"use client";

import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { applyTheme, showTheme } from "@/lib/prefs";
import type { Theme } from "@/lib/prefs";

const ThemeContext = createContext<{ theme: Theme; setTheme: (theme: Theme) => void }>({
  theme: "light",
  setTheme: () => {},
});

export const useTheme = () => useContext(ThemeContext);

export function ThemeProvider({ initial, children }: { initial: Theme; children: ReactNode }) {
  const [theme, setThemeState] = useState(initial);
  const setTheme = (next: Theme) => {
    applyTheme(next);
    setThemeState(next);
  };
  return <ThemeContext value={{ theme, setTheme }}>{children}</ThemeContext>;
}

// a page that's dark in either theme, without touching the visitor's choice
export function AlwaysDark() {
  const { theme } = useTheme();
  useLayoutEffect(() => {
    showTheme("dark");
    return () => showTheme(theme);
  }, [theme]);
  return null;
}

export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const t = useTranslations("theme");
  const { theme, setTheme } = useTheme();
  const toDark = theme === "light";
  const toggle = () => setTheme(toDark ? "dark" : "light");
  const Icon = toDark ? MoonIcon : SunIcon;

  if (withLabel) {
    return (
      <Button variant="ghost" size="sm" className="w-full justify-start" onPress={toggle}>
        <Icon />
        {t(toDark ? "dark" : "light")}
      </Button>
    );
  }
  return (
    <Button variant="ghost" size="sm" isIconOnly aria-label={t(toDark ? "toDark" : "toLight")} onPress={toggle}>
      <Icon />
    </Button>
  );
}

export function SunIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

export function MoonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  );
}
