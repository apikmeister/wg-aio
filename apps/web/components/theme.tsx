"use client";

import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { THEME_COOKIE, writePrefCookie } from "@/lib/prefs";
import type { Mode } from "@/lib/prefs";

const ThemeContext = createContext<{ mode: Mode; toggle: () => void }>({ mode: "light", toggle: () => {} });

export function ThemeProvider({ initial, children }: { initial: Mode; children: ReactNode }) {
  const [mode, setMode] = useState(initial);
  const toggle = () => {
    const next: Mode = mode === "dark" ? "light" : "dark";
    const html = document.documentElement;
    html.classList.remove(mode, `wg-${mode}`);
    html.classList.add(next, `wg-${next}`);
    writePrefCookie(THEME_COOKIE, next);
    setMode(next);
  };
  return <ThemeContext value={{ mode, toggle }}>{children}</ThemeContext>;
}

export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const t = useTranslations("theme");
  const { mode, toggle } = useContext(ThemeContext);
  const toDark = mode === "light";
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

function SunIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
    </svg>
  );
}
