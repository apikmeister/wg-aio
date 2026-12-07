"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Input, Label, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { linkStyle } from "@/components/links";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";

// the answer is the same whether or not anyone signs in with that email or phone
export function ForgotPassword({ inboxHref = null }: { inboxHref?: string | null }) {
  const t = useTranslations("signInHelp");
  const [identifier, setIdentifier] = useState("");

  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/auth/forgot", { body: { identifier: toIdentifier(identifier) } })),
  });

  const back = (
    <Link href="/sign-in" className={`self-start ${linkStyle}`}>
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
      <ScreenProblem error={send.error} messages="signInHelp" />
      <Button type="submit" variant="primary" fullWidth isPending={send.isPending} isDisabled={!identifier.trim()}>
        {t("send")}
      </Button>
      {back}
    </form>
  );
}
