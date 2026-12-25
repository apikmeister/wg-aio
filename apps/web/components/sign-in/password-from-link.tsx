"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { NewPasswordField, usePasswordFailure } from "@/components/passwords";
import { ProblemAlert } from "@/components/problem-state";
import { LinkTroubleCard, linkTrouble } from "@/components/sign-in/link-trouble";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import type { CardText } from "@/components/sign-in/sign-in-card";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { SignedInSite } from "@/lib/site";

// a Staff invite is admin only; a reset link comes from either site
type Props = { token: string | null; card: CardText } & (
  { kind: "invite"; site: "admin" } | { kind: "reset"; site: SignedInSite }
);

type Body = { token: string; password: string };

const savePassword = (kind: Props["kind"], site: SignedInSite, body: Body) => {
  if (kind === "invite") return api.POST("/api/admin/auth/invite/accept", { body });
  return site === "club" ? api.POST("/api/club/auth/reset", { body }) : api.POST("/api/admin/auth/reset", { body });
};

export function PasswordFromLink({ kind, site, token, card }: Props) {
  const t = useTranslations("signInHelp");
  const passwordFailure = usePasswordFailure();
  const [password, setPassword] = useState("");
  const [checked, setChecked] = useState(false);

  const save = useMutation({
    mutationFn: (body: Body) => dataOrThrow(savePassword(kind, site, body)),
  });

  const trouble = token ? (save.isError ? linkTrouble(save.error) : null) : "missing";
  if (trouble) return <LinkTroubleCard card={card} kind={kind} trouble={trouble} />;

  if (save.isSuccess) {
    return (
      <SignInCard {...card}>
        <div role="status" className="flex flex-col items-start gap-3">
          <p className="font-semibold">{t("passwordSet")}</p>
          <p className="text-sm text-muted">{t("passwordSetBody")}</p>
          <Link href="/sign-in" className={`${buttonVariants({ variant: "primary" })} min-h-11`}>
            {t("signIn")}
          </Link>
        </div>
      </SignInCard>
    );
  }

  const failure = checked && !password ? t("passwordMissing") : passwordFailure(save.error, "password");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (token && password) save.mutate({ token, password });
  };

  return (
    <SignInCard {...card}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <NewPasswordField label={t("newPassword")} value={password} onChange={setPassword} failure={failure} />
        {save.isError && !failure && <ProblemAlert problem={problemInfo(save.error)} />}
        <Button type="submit" variant="primary" fullWidth isPending={save.isPending}>
          {t("setPassword")}
        </Button>
      </form>
    </SignInCard>
  );
}
