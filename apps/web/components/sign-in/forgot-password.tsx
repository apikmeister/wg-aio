"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Input, Label, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";

// the answer is the same whether or not the account exists
export function ForgotPassword({ inboxHref = null }: { inboxHref?: string | null }) {
  const t = useTranslations("account");
  const [identifier, setIdentifier] = useState("");

  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/auth/forgot", { body: { identifier: toIdentifier(identifier) } })),
  });

  const back = (
    <Link href="/sign-in" className="text-sm font-semibold underline underline-offset-4">
      {t("backToSignIn")}
    </Link>
  );

  if (send.isSuccess) {
    return (
      <div role="status" className="flex flex-col items-start gap-3">
        <p className="font-semibold">{t("sent")}</p>
        <p className="text-sm text-muted">{t("sentBody")}</p>
        {inboxHref && (
          <a href={inboxHref} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("openInbox")}
          </a>
        )}
        {back}
      </div>
    );
  }

  const problem = send.isError ? problemInfo(send.error) : null;
  const text =
    problem?.slug === "too-many-requests"
      ? t("problems.too-many-requests", { minutes: Math.max(1, Math.ceil((problem.retryAfterSeconds ?? 60) / 60)) })
      : problem?.slug === "validation"
        ? t("problems.validation")
        : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <TextField value={identifier} onChange={setIdentifier}>
        <Label>{t("identifier")}</Label>
        <Input autoComplete="username" />
      </TextField>
      <ProblemAlert problem={problem} text={text} />
      <Button type="submit" variant="primary" fullWidth isPending={send.isPending} isDisabled={!identifier.trim()}>
        {t("send")}
      </Button>
      {back}
    </form>
  );
}
