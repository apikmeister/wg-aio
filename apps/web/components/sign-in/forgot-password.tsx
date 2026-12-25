"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { linkStyle } from "@/components/links";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";
import type { SignedInSite } from "@/lib/site";

// staff may give an email or a phone; a Customer resets by their verified email only
const askForLink = (site: SignedInSite, typed: string) =>
  site === "club"
    ? api.POST("/api/club/auth/forgot", { body: { email: typed.trim() } })
    : api.POST("/api/admin/auth/forgot", { body: { identifier: toIdentifier(typed) } });

// the answer is the same whether or not anyone signs in with that email or phone
export function ForgotPassword({ site, inboxHref = null }: { site: SignedInSite; inboxHref?: string | null }) {
  const t = useTranslations("signInHelp");
  const tClub = useTranslations("signInHelp.club");
  const [identifier, setIdentifier] = useState("");
  const [checked, setChecked] = useState(false);
  const words = (key: "identifier" | "identifierMissing" | "sent") => (site === "club" ? tClub(key) : t(key));

  const send = useMutation({
    mutationFn: () => dataOrThrow(askForLink(site, identifier)),
  });

  const back = (
    <Link href="/sign-in" className={`self-start ${linkStyle}`}>
      {t("backToSignIn")}
    </Link>
  );

  if (send.isSuccess) {
    return (
      <div role="status" className="flex flex-col items-start gap-3">
        <p className="font-semibold">{words("sent")}</p>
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
    setChecked(true);
    if (identifier.trim()) send.mutate();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <TextField value={identifier} onChange={setIdentifier} isInvalid={checked && !identifier.trim()}>
        <Label>{words("identifier")}</Label>
        <Input {...(site === "club" ? { type: "email", inputMode: "email" as const } : {})} autoComplete="username" />
        <FieldError>{words("identifierMissing")}</FieldError>
      </TextField>
      <ScreenProblem error={send.error} messages={site === "club" ? ["signInHelp.club", "signInHelp"] : "signInHelp"} />
      <Button type="submit" variant="primary" fullWidth isPending={send.isPending}>
        {t("send")}
      </Button>
      {back}
    </form>
  );
}
