"use client";

import { Description, Label, Radio, RadioGroup } from "@heroui/react";
import { SIZE_CLASSES } from "@wg/contract/client";
import { useTranslations } from "next-intl";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";

export type SizeClass = (typeof SIZE_CLASSES)[number];

// a short row of radios under one label
export function InlineRadios<T extends string>({
  label,
  hint,
  values,
  name,
  value,
  onChange,
}: {
  label: string;
  hint?: string | undefined;
  values: readonly T[];
  name: (value: T) => string;
  value: T | null;
  onChange: (value: T) => void;
}) {
  return (
    <RadioGroup value={value} onChange={(v) => onChange(v as T)} className="flex flex-col gap-2">
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {values.map((v) => (
          <Radio key={v} value={v}>
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              <Label>{name(v)}</Label>
            </Radio.Content>
          </Radio>
        ))}
      </div>
      {hint && <Description>{hint}</Description>}
    </RadioGroup>
  );
}

// the language a new Customer's WhatsApp messages go out in
export function LanguageRadios(props: {
  label: string;
  hint?: string;
  value: Locale;
  onChange: (value: Locale) => void;
}) {
  const t = useTranslations("language");
  return <InlineRadios {...props} values={LOCALES} name={(l) => t(l)} />;
}

export function SizeRadios(props: { label: string; value: SizeClass | null; onChange: (value: SizeClass) => void }) {
  const t = useTranslations("club.sizes");
  return <InlineRadios {...props} values={SIZE_CLASSES} name={(s) => t(s)} />;
}
