"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import type { LoginMe } from "@/components/profile/queries";
import { useTheme } from "@/components/theme";
import { api, dataOrThrow } from "@/lib/api/browser";
import { LANG_COOKIE, writePrefCookie } from "@/lib/prefs";
import type { Locale, ThemeChoice } from "@/lib/prefs";
import type { SignedInSite } from "@/lib/site";

// a Login's saved language and theme: cookies for the next first paint, the theme now, and a refresh when the words change
export function useApplySavedPrefs() {
  const router = useRouter();
  const locale = useLocale();
  const { setTheme } = useTheme();
  return (saved: { uiLanguage: Locale; theme: ThemeChoice }, goTo?: string) => {
    writePrefCookie(LANG_COOKIE, saved.uiLanguage);
    setTheme(saved.theme);
    if (goTo) router.replace(goTo);
    if (goTo || saved.uiLanguage !== locale) router.refresh();
  };
}

type PrefsBody = { uiLanguage: Locale } | { theme: ThemeChoice };

const savePrefs = (site: SignedInSite, body: PrefsBody) =>
  site === "club"
    ? api.PUT("/api/club/profile/preferences", { body })
    : api.PUT("/api/admin/profile/preferences", { body });

// saves one choice to the Login, keeps the Profile page in step, then applies it here
export function useSavePrefs(site: SignedInSite, profileKey: QueryKey) {
  const queryClient = useQueryClient();
  const apply = useApplySavedPrefs();
  return useMutation({
    mutationFn: (body: PrefsBody) => dataOrThrow(savePrefs(site, body)),
    onSuccess: (me) => {
      queryClient.setQueryData<{ me: LoginMe }>(profileKey, (p) => p && { ...p, me });
      apply(me);
    },
  });
}
