"use client";

import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { Button, Dropdown } from "@heroui/react";
import { useTranslations } from "next-intl";
import { applyTheme, phoneTheme, showTheme } from "@/lib/prefs";
import type { Theme, ThemeChoice } from "@/lib/prefs";

// theme is what's painted; choice is what the person picked, which may be the phone's setting
const ThemeContext = createContext<{ theme: Theme; choice: ThemeChoice; setTheme: (choice: ThemeChoice) => void }>({
  theme: "light",
  choice: "system",
  setTheme: () => {},
});

export const useTheme = () => useContext(ThemeContext);

export function ThemeProvider({
  initial,
  choice: initialChoice,
  children,
}: {
  initial: Theme;
  choice?: ThemeChoice | undefined;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState(initial);
  const [choice, setChoice] = useState<ThemeChoice>(initialChoice ?? initial);
  useLayoutEffect(() => {
    const dark = choice === "system" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;
    if (!dark) return;
    const follow = () => {
      const next = phoneTheme();
      showTheme(next);
      setThemeState(next);
    };
    follow();
    dark.addEventListener("change", follow);
    return () => dark.removeEventListener("change", follow);
  }, [choice]);
  const setTheme = (next: ThemeChoice) => {
    applyTheme(next);
    setChoice(next);
    if (next !== "system") setThemeState(next);
  };
  return <ThemeContext value={{ theme, choice, setTheme }}>{children}</ThemeContext>;
}

const CHOICES = ["light", "dark", "system"] as const satisfies readonly ThemeChoice[];
const CHOICE_ICON = { light: SunIcon, dark: MoonIcon, system: DeviceIcon };

export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const t = useTranslations("theme");
  const { choice, setTheme } = useTheme();
  const Icon = CHOICE_ICON[choice];

  return (
    <Dropdown>
      {withLabel ? (
        <Button variant="ghost" size="sm" className="w-full justify-start" aria-label={t("menu", { now: t(choice) })}>
          <Icon />
          {t(choice)}
        </Button>
      ) : (
        <Button variant="ghost" size="sm" isIconOnly aria-label={t("menu", { now: t(choice) })}>
          <Icon />
        </Button>
      )}
      <Dropdown.Popover placement={withLabel ? "top start" : "bottom end"}>
        <Dropdown.Menu
          aria-label={t("label")}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[choice]}
          onSelectionChange={(keys) => {
            const [picked] = keys;
            if (picked !== undefined) setTheme(picked as ThemeChoice);
          }}
        >
          {CHOICES.map((c) => {
            const ItemIcon = CHOICE_ICON[c];
            return (
              <Dropdown.Item key={c} id={c} textValue={t(c)}>
                <ItemIcon />
                {t(c)}
                <Dropdown.ItemIndicator />
              </Dropdown.Item>
            );
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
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

// half light, half dark: whichever the device is set to
function DeviceIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
    </svg>
  );
}
