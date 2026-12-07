"use client";

import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { useTheme } from "@/components/theme";
import { LANG_COOKIE, writePrefCookie } from "@/lib/prefs";
import type { Locale, Theme } from "@/lib/prefs";

// a Login's saved language and theme: cookies for the next first paint, the theme now, and a refresh when the words change
export function useApplySavedPrefs() {
  const router = useRouter();
  const locale = useLocale();
  const { setTheme } = useTheme();
  return (saved: { uiLanguage: Locale; theme: Theme }, goTo?: string) => {
    writePrefCookie(LANG_COOKIE, saved.uiLanguage);
    setTheme(saved.theme);
    if (goTo) router.replace(goTo);
    if (goTo || saved.uiLanguage !== locale) router.refresh();
  };
}
