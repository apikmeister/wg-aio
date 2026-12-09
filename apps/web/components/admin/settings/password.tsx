"use client";

import { Description, Input, Label, TextField } from "@heroui/react";
import { useTranslations } from "next-intl";

// the wording every settings save shares, after a part's own
export const SETTINGS_PROBLEMS = ["settings"];

// re-entered on every save; the server only takes the change within minutes of it
export function PasswordField({
  value,
  onChange,
  isDisabled,
}: {
  value: string;
  onChange: (value: string) => void;
  isDisabled: boolean;
}) {
  const t = useTranslations("settings");
  return (
    <TextField value={value} onChange={onChange} isDisabled={isDisabled} className="max-w-sm">
      <Label>{t("password")}</Label>
      <Input type="password" autoComplete="current-password" />
      <Description>{t("passwordHint")}</Description>
    </TextField>
  );
}
