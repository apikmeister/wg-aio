import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClubSignIn } from "@/components/sign-in/club-sign-in";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import { fetchMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("clubTitle") };
}

export default async function ClubSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ persona?: string | string[] }>;
}) {
  // a backend hiccup shouldn't hide the form
  if (await fetchMe("club").catch(() => null)) redirect("/");
  const t = await getTranslations();
  const { demoMode } = serverEnv();
  const { persona } = await searchParams;
  return (
    <SignInCard app={t("app.club")} title={t("signIn.clubTitle")} lead={t("signIn.clubLead")}>
      <ClubSignIn demo={demoMode} persona={typeof persona === "string" ? persona : null} />
    </SignInCard>
  );
}
