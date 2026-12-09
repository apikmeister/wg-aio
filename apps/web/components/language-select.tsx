"use client";

import { Label, ListBox, Select } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { LANG_COOKIE, LOCALES, isLocale, writePrefCookie } from "@/lib/prefs";

// compact for a header, where the label is read out but not shown
export function LanguageSelect({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("language");
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Select
      className="flex-row items-center gap-2"
      value={locale}
      isDisabled={pending}
      onChange={(key) => {
        if (!isLocale(key)) return;
        writePrefCookie(LANG_COOKIE, key);
        startTransition(() => router.refresh());
      }}
    >
      <Label className={compact ? "sr-only" : "text-sm text-muted"}>{t("label")}</Label>
      <Select.Trigger className={compact ? "min-w-28" : "min-w-36"}>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {LOCALES.map((l) => (
            <ListBox.Item key={l} id={l} textValue={t(l)} lang={l}>
              {t(l)}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
