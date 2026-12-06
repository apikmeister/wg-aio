"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { api, dataOrThrow } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";
import { Choice, InboxLink, ProblemAlert, ROLES, STAFF_KEY, flaggedFields } from "./shared";
import type { Field, Role } from "./shared";

type Props = { ownBranchId: string | null; inboxHref: string | null };

export function StaffInvite({ ownBranchId, inboxHref }: Props) {
  const t = useTranslations("staff");
  const tRoles = useTranslations("roles");
  const tLanguage = useTranslations("language");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>("front_desk");
  const [language, setLanguage] = useState<Locale>(locale as Locale);

  const invite = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/staff", {
          body: {
            role,
            branchId: ownBranchId,
            displayName,
            ...(email.trim() ? { email: email.trim() } : {}),
            ...(phone.trim() ? { phone: toIdentifier(phone) } : {}),
            language,
          },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  });

  const startOver = () => {
    setDisplayName("");
    setEmail("");
    setPhone("");
    invite.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    invite.mutate();
  };

  if (invite.isSuccess) {
    return (
      <div role="status" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-5">
        <p className="font-semibold">{t("inviteSent", { name: displayName })}</p>
        {inboxHref && <InboxLink href={inboxHref} />}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button variant="secondary" size="sm" onPress={startOver}>
            {t("inviteAnother")}
          </Button>
          <Link href="/staff" className="text-sm font-semibold underline underline-offset-4">
            {t("back")}
          </Link>
        </div>
      </div>
    );
  }

  const flagged = invite.isError ? flaggedFields(invite.error) : [];
  const fieldError = (f: Field) => (flagged.includes(f) ? t(`fieldErrors.${f}`) : undefined);
  const branchError = fieldError("branchId");

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-5" noValidate>
      <TextField value={displayName} onChange={setDisplayName} isInvalid={!!fieldError("displayName")}>
        <Label>{t("displayName")}</Label>
        <Input autoComplete="off" />
        <FieldError>{fieldError("displayName")}</FieldError>
      </TextField>
      <div className="flex flex-col gap-3">
        <TextField value={email} onChange={setEmail} isInvalid={!!fieldError("email")}>
          <Label>{t("email")}</Label>
          <Input type="email" autoComplete="off" />
          <FieldError>{fieldError("email")}</FieldError>
        </TextField>
        <TextField value={phone} onChange={setPhone} isInvalid={!!fieldError("phone")}>
          <Label>{t("phone")}</Label>
          <Input type="tel" inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
          <Description>{t("contactHint")}</Description>
          <FieldError>{fieldError("phone")}</FieldError>
        </TextField>
      </div>
      <Choice
        label={t("role")}
        value={role}
        onChange={setRole}
        error={fieldError("role")}
        options={ROLES.map((r) => ({ value: r, label: tRoles(r) }))}
      />
      <Choice
        label={t("language")}
        value={language}
        onChange={setLanguage}
        error={fieldError("language")}
        options={LOCALES.map((l) => ({ value: l, label: tLanguage(l) }))}
      />
      {invite.isError && <ProblemAlert error={invite.error} details={branchError ? [branchError] : []} />}
      <Button type="submit" variant="primary" className="self-start" isPending={invite.isPending}>
        {t("sendInvite")}
      </Button>
    </form>
  );
}
