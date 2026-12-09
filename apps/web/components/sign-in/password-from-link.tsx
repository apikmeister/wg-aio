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
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import type { SignedInSite } from "@/lib/site";

// a Staff invite is admin only; a reset link comes from either site
type Props =
  | { kind: "invite"; site?: "admin"; token: string | null }
  | { kind: "reset"; site?: SignedInSite; token: string | null };

type Body = { token: string; password: string };

// a token the server won't take, for whatever reason, means the link is no good
export const linkGone = (error: unknown) =>
  problemInfo(error).slug === "invalid-token" || problemFields(error, ["token"]).length > 0;

const savePassword = (kind: Props["kind"], site: SignedInSite, body: Body) => {
  if (kind === "invite") return api.POST("/api/admin/auth/invite/accept", { body });
  return site === "club" ? api.POST("/api/club/auth/reset", { body }) : api.POST("/api/admin/auth/reset", { body });
};

export function PasswordFromLink({ kind, site = "admin", token }: Props) {
  const t = useTranslations("signInHelp");
  const passwordFailure = usePasswordFailure();
  const [password, setPassword] = useState("");

  const save = useMutation({
    mutationFn: (body: Body) => dataOrThrow(savePassword(kind, site, body)),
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

  const failure = passwordFailure(save.error, "password");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ token, password });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <NewPasswordField label={t("newPassword")} value={password} onChange={setPassword} failure={failure} />
      {save.isError && !failure && <ProblemAlert problem={problemInfo(save.error)} />}
      <Button type="submit" variant="primary" fullWidth isPending={save.isPending} isDisabled={!password}>
        {t("setPassword")}
      </Button>
    </form>
  );
}
