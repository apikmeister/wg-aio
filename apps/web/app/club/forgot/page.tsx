import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ForgotPassword } from "@/components/sign-in/forgot-password";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("signInHelp"))("forgotTitle") };
}

export default async function ClubForgotPage() {
  const t = await getTranslations();
  const env = serverEnv();
  return (
    <SignInCard app={t("app.club")} title={t("signInHelp.forgotTitle")} lead={t("signInHelp.club.forgotLead")}>
      <ForgotPassword site="club" inboxHref={env.demoMode ? `${env.origins.root}/demo/inbox` : null} />
    </SignInCard>
  );
}
