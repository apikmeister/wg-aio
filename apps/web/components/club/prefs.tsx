"use client";

import { Button, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useApplySavedPrefs } from "@/components/saved-prefs";
import { MoonIcon, SunIcon, useTheme } from "@/components/theme";
import { api, dataOrThrow } from "@/lib/api/browser";
import { CLUB_PROFILE_KEY } from "@/lib/club";
import type { ClubProfile } from "@/lib/club";
import { LOCALES, isLocale } from "@/lib/prefs";
import type { Locale, Theme } from "@/lib/prefs";

const SHORT: Record<Locale, string> = { en: "EN", ms: "BM", "zh-CN": "中文" };

// saved to the Login first; the cookies follow so the next first paint matches
export function MemberPrefs() {
  const t = useTranslations();
  const locale = useLocale();
  const { theme } = useTheme();
  const apply = useApplySavedPrefs();
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: (body: { uiLanguage: Locale } | { theme: Theme }) =>
      dataOrThrow(api.PUT("/api/club/profile/preferences", { body })),
    onSuccess: (me) => {
      // the Profile page marks the same choices
      queryClient.setQueryData<ClubProfile>(CLUB_PROFILE_KEY, (p) => p && { ...p, me });
      apply(me);
    },
  });

  const toDark = theme === "light";
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1">
        <ToggleButtonGroup
          aria-label={t("language.label")}
          selectionMode="single"
          disallowEmptySelection
          size="sm"
          isDisabled={save.isPending}
          selectedKeys={[locale]}
          onSelectionChange={(keys) => {
            const [picked] = keys;
            if (isLocale(picked) && picked !== locale) save.mutate({ uiLanguage: picked });
          }}
        >
          {LOCALES.map((l) => (
            <ToggleButton key={l} id={l} aria-label={t(`language.${l}`)} lang={l} className="min-w-9 px-2">
              {SHORT[l]}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Button
          variant="ghost"
          size="sm"
          isIconOnly
          isDisabled={save.isPending}
          aria-label={t(toDark ? "theme.toDark" : "theme.toLight")}
          onPress={() => save.mutate({ theme: toDark ? "dark" : "light" })}
        >
          {toDark ? <MoonIcon /> : <SunIcon />}
        </Button>
      </div>
      {save.isError && (
        <p role="alert" className="text-xs text-danger">
          {t("club.prefs.failed")}
        </p>
      )}
    </div>
  );
}
