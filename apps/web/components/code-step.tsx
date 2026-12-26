"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { useTranslations } from "next-intl";
import { formatPhone } from "@/lib/phone";

// the second step after a code goes to a phone: type it, send it again, or use another number
export function CodeStep({
  sentTo,
  hint,
  code,
  onCode,
  locked = false,
  problem,
  submitLabel,
  pending,
  onSubmit,
  extra,
  resendIn,
  resendPending,
  onResend,
  onChangeNumber,
}: {
  sentTo: string;
  hint?: string | undefined;
  code: string;
  onCode: (code: string) => void;
  locked?: boolean;
  problem: ReactNode;
  submitLabel: string;
  pending: boolean;
  onSubmit: () => void;
  extra?: ReactNode;
  resendIn: number;
  resendPending: boolean;
  onResend: () => void;
  onChangeNumber: () => void;
}) {
  const t = useTranslations("signIn");
  const [checked, setChecked] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (code.length === 6) onSubmit();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <p className="text-sm text-muted" role="status">
        {t("codeSent", { phone: formatPhone(sentTo) })}
        {hint && ` ${hint}`}
      </p>
      <TextField
        value={code}
        onChange={(v) => onCode(v.replace(/\D/g, "").slice(0, 6))}
        isDisabled={locked}
        isInvalid={checked && code.length !== 6}
      >
        <Label>{t("code")}</Label>
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="tracking-[0.4em]" />
        <FieldError>{t("codeMissing")}</FieldError>
      </TextField>
      {extra}
      {problem}
      <Button type="submit" variant="primary" fullWidth isPending={pending} isDisabled={locked}>
        {submitLabel}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" isDisabled={resendIn > 0 || resendPending} onPress={onResend}>
          {resendIn > 0 ? t("resendIn", { seconds: resendIn }) : t("resend")}
        </Button>
        <Button variant="ghost" size="sm" onPress={onChangeNumber}>
          {t("changePhone")}
        </Button>
      </div>
    </form>
  );
}
