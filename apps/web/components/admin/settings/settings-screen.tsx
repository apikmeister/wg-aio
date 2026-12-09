"use client";

import { useId } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AREAS } from "./area";
import { BookingTermsSettings } from "./booking-terms";
import { ClubNumbersSettings } from "./club-numbers";

// each part loads and saves on its own, so one failing leaves the other usable
export function SettingsScreen() {
  const t = useTranslations("settings");
  const moreId = useId();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <nav aria-labelledby={moreId} className="flex flex-col gap-3">
        <h2 id={moreId} className="wg-display text-lg font-bold">
          {t("more")}
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {AREAS.map(({ key, href }) => (
            <li key={key} className="flex">
              <Link
                href={href}
                className="flex w-full flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4 hover:border-accent focus-visible:border-accent"
              >
                <span className="font-semibold">{t(`areas.${key}.title`)}</span>
                <span className="text-sm text-muted">{t(`areas.${key}.lead`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <BookingTermsSettings />
      <ClubNumbersSettings />
    </div>
  );
}
