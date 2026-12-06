"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { LANG_COOKIE, LOCALES, isLocale, writePrefCookie } from "@/lib/prefs";

export function LanguageSelect() {
  const t = useTranslations("language");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <label className="inline-flex items-center gap-2 text-sm">
      <span className="text-muted">{t("label")}</span>
      <select
        value={locale}
        disabled={pending}
        onChange={(e) => {
          if (!isLocale(e.target.value)) return;
          writePrefCookie(LANG_COOKIE, e.target.value);
          startTransition(() => router.refresh());
        }}
        className="rounded-[calc(var(--radius)*0.75)] border border-field-border bg-field-background px-2 py-1 text-field-foreground"
      >
        {LOCALES.map((l) => (
          <option key={l} value={l} lang={l}>
            {t(l)}
          </option>
        ))}
      </select>
    </label>
  );
}
