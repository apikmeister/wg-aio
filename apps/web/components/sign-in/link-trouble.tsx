"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import type { CardText } from "@/components/sign-in/sign-in-card";
import { problemFields, problemInfo } from "@/lib/api/browser";

export type LinkKind = "invite" | "reset" | "verify";
type Trouble = "missing" | "gone";

// a token the server couldn't even read was cut short; one it read and turned down was used or ran out
export function linkTrouble(error: unknown): Trouble | null {
  if (problemFields(error, ["token"]).length > 0) return "missing";
  return problemInfo(error).slug === "invalid-token" ? "gone" : null;
}

const BODY = {
  invite: { missing: "inviteMissingBody", gone: "inviteGoneBody" },
  reset: { missing: "resetMissingBody", gone: "resetGoneBody" },
  verify: { missing: "verifyMissingBody", gone: "verifyGoneBody" },
} as const;

// says what's wrong with the link in the title, then how to get a new one or go back to sign-in
export function LinkTroubleCard({ card, kind, trouble }: { card: CardText; kind: LinkKind; trouble: Trouble }) {
  const t = useTranslations("signInHelp");
  const again =
    kind === "verify" ? { href: "/profile", label: t("toProfile") } : { href: "/forgot", label: t("askAgain") };
  const button = (variant: "primary" | "secondary") => `${buttonVariants({ variant })} min-h-11 w-full`;
  return (
    <SignInCard
      {...card}
      title={t(trouble === "missing" ? "linkMissingTitle" : "linkGoneTitle")}
      lead={t(BODY[kind][trouble])}
      alert
    >
      <div className="flex flex-col gap-2">
        <Link href={again.href} className={button("primary")}>
          {again.label}
        </Link>
        <Link href="/sign-in" className={button("secondary")}>
          {t("backToSignIn")}
        </Link>
      </div>
    </SignInCard>
  );
}
