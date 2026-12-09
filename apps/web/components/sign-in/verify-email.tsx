"use client";

import Link from "next/link";
import { Button } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { linkGone } from "./password-from-link";

// spent on a tap, not on load, so a link preview can't use it up
export function VerifyEmail({ token }: { token: string | null }) {
  const t = useTranslations("signInHelp");
  const verify = useMutation({
    mutationFn: (body: { token: string }) => dataOrThrow(api.POST("/api/club/auth/verify-email", { body })),
  });

  if (!token || (verify.isError && linkGone(verify.error))) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="font-semibold">{t("linkGone")}</p>
        <p className="text-sm text-muted">{t("verifyGoneBody")}</p>
        <Link href="/profile" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {t("toProfile")}
        </Link>
      </div>
    );
  }

  if (verify.isSuccess) {
    return (
      <div role="status" className="flex flex-col items-start gap-3">
        <p className="font-semibold">{t("verified")}</p>
        <p className="text-sm text-muted">{t("verifiedBody")}</p>
        <Link href="/" className={buttonVariants({ variant: "primary", size: "sm" })}>
          {t("openClub")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {verify.isError && <ProblemAlert problem={problemInfo(verify.error)} />}
      <Button variant="primary" fullWidth isPending={verify.isPending} onPress={() => verify.mutate({ token })}>
        {t("verify")}
      </Button>
    </div>
  );
}
