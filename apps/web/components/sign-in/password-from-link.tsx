"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";

type Props = { kind: "invite" | "reset"; token: string | null };

// the rule the server named, worded for the reader
export function usePasswordRule() {
  const t = useTranslations("account.passwordRules");
  return (error: unknown, field: string) => {
    const raw = (error as { errors?: { path?: unknown; message?: unknown }[] } | null)?.errors;
    const rule = Array.isArray(raw) ? raw.find((e) => e.path === field)?.message : undefined;
    if (typeof rule !== "string") return undefined;
    return t.has(rule as "too-short") ? t(rule as "too-short") : t("other");
  };
}

// a token the server won't take, for whatever reason, means the link is no good
const linkGone = (error: unknown) =>
  problemInfo(error).slug === "invalid-token" || problemFields(error, ["token"]).length > 0;

export function PasswordFromLink({ kind, token }: Props) {
  const t = useTranslations("account");
  const passwordRule = usePasswordRule();
  const [password, setPassword] = useState("");

  const save = useMutation({
    mutationFn: (body: { token: string; password: string }) =>
      dataOrThrow(
        kind === "invite"
          ? api.POST("/api/admin/auth/invite/accept", { body })
          : api.POST("/api/admin/auth/reset", { body }),
      ),
  });

  if (!token || (save.isError && linkGone(save.error))) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="font-semibold">{t("linkGone")}</p>
        <p className="text-sm text-muted">{t(kind === "invite" ? "inviteGoneBody" : "resetGoneBody")}</p>
        <Link href="/forgot" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {t("askAgain")}
        </Link>
      </div>
    );
  }

  if (save.isSuccess) {
    return (
      <div role="status" className="flex flex-col items-start gap-3">
        <p className="font-semibold">{t("passwordSet")}</p>
        <p className="text-sm text-muted">{t("passwordSetBody")}</p>
        <Link href="/sign-in" className={buttonVariants({ variant: "primary", size: "sm" })}>
          {t("signIn")}
        </Link>
      </div>
    );
  }

  const rule = save.isError ? passwordRule(save.error, "password") : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ token, password });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <TextField value={password} onChange={setPassword} isInvalid={!!rule}>
        <Label>{t("newPassword")}</Label>
        <Input type="password" autoComplete="new-password" />
        {rule ? <FieldError>{rule}</FieldError> : <Description>{t("passwordHint")}</Description>}
      </TextField>
      {save.isError && !rule && <ProblemAlert problem={problemInfo(save.error)} />}
      <Button type="submit" variant="primary" fullWidth isPending={save.isPending} isDisabled={!password}>
        {t("setPassword")}
      </Button>
    </form>
  );
}
