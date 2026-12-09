"use client";

import { useTranslations } from "next-intl";
import { BookingTermsSettings } from "./booking-terms";
import { ClubNumbersSettings } from "./club-numbers";

// each part loads and saves on its own, so one failing leaves the other usable
export function SettingsScreen() {
  const t = useTranslations("settings");
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <BookingTermsSettings />
      <ClubNumbersSettings />
    </div>
  );
}
