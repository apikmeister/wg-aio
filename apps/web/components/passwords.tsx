"use client";

import { Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useTranslations } from "next-intl";
import { problemFieldMessage } from "@/lib/api/browser";

// the server's word on the field, e.g. "too-short", worded for the reader
export function usePasswordFailure() {
  const t = useTranslations("passwords.failures");
  return (error: unknown, field: string) => {
    const failure = problemFieldMessage(error, field);
    if (failure === undefined) return undefined;
    return t.has(failure) ? t(failure) : t("other");
  };
}

// a new password: the rule stated once, and what the server found wrong with this one
export function NewPasswordField({
  label,
  value,
  onChange,
  failure,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  failure: string | undefined;
}) {
  const t = useTranslations("passwords");
  return (
    <TextField value={value} onChange={onChange} isInvalid={!!failure}>
      <Label>{label}</Label>
      <Input type="password" autoComplete="new-password" />
      <Description>{t("rule")}</Description>
      <FieldError>{failure}</FieldError>
    </TextField>
  );
}
