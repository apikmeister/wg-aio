"use client";

import { useId } from "react";
import { Input, ListBox, Select, TextField } from "@heroui/react";
import { useTranslations } from "next-intl";
import { COUNTRY_CODES } from "@/lib/phone";

// a country code picker (+60 first) beside the local number
export function PhoneField({
  label,
  countryCode,
  onCountryCode,
  local,
  onLocal,
}: {
  label: string;
  countryCode: string;
  onCountryCode: (code: string) => void;
  local: string;
  onLocal: (local: string) => void;
}) {
  const t = useTranslations("signIn");
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <div className="flex gap-2">
        <Select
          aria-label={t("country")}
          className="w-28 shrink-0"
          value={countryCode}
          onChange={(key) => {
            if (key !== null) onCountryCode(String(key));
          }}
        >
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {COUNTRY_CODES.map((c) => (
                <ListBox.Item key={c} id={c} textValue={c}>
                  {c}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
        <TextField aria-labelledby={id} className="min-w-0 flex-1" value={local} onChange={onLocal}>
          <Input type="tel" inputMode="tel" autoComplete="tel-national" placeholder={t("phonePlaceholder")} />
        </TextField>
      </div>
    </div>
  );
}
