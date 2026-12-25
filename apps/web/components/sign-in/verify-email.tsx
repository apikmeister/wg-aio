"use client";

import Link from "next/link";
import { Button } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { LinkTroubleCard, linkTrouble } from "@/components/sign-in/link-trouble";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import type { CardText } from "@/components/sign-in/sign-in-card";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";

// spent on a tap, not on load, so a link preview can't use it up
export function VerifyEmail({ token, card }: { token: string | null; card: CardText }) {
  const t = useTranslations("signInHelp");
  const verify = useMutation({
    mutationFn: (body: { token: string }) => dataOrThrow(api.POST("/api/club/auth/verify-email", { body })),
  });

  const trouble = token ? (verify.isError ? linkTrouble(verify.error) : null) : "missing";
  if (!token || trouble) return <LinkTroubleCard card={card} kind="verify" trouble={trouble ?? "missing"} />;

  if (verify.isSuccess) {
    return (
      <SignInCard {...card}>
        <div role="status" className="flex flex-col items-start gap-3">
          <p className="font-semibold">{t("verified")}</p>
          <p className="text-sm text-muted">{t("verifiedBody")}</p>
          <Link href="/" className={`${buttonVariants({ variant: "primary" })} min-h-11`}>
            {t("openClub")}
          </Link>
        </div>
      </SignInCard>
    );
  }

  return (
    <SignInCard {...card}>
      <div className="flex flex-col gap-4">
        {verify.isError && <ProblemAlert problem={problemInfo(verify.error)} />}
        <Button variant="primary" fullWidth isPending={verify.isPending} onPress={() => verify.mutate({ token })}>
          {t("verify")}
        </Button>
      </div>
    </SignInCard>
  );
}
