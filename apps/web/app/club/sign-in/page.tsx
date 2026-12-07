import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ClubSignIn } from "@/components/sign-in/club-sign-in";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import { fetchMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";
import { pickedPersona, returnTo } from "@/lib/server/request";
import type { SignInSearch } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("clubTitle") };
}

export default async function ClubSignInPage(props: SignInSearch) {
  const back = await returnTo(props);
  // a backend hiccup shouldn't hide the form
  if (await fetchMe("club").catch(() => null)) redirect(back ?? "/");
  const t = await getTranslations();
  const { demoMode } = serverEnv();
  return (
    <SignInCard app={t("app.club")} title={t("signIn.clubTitle")} lead={t("signIn.clubLead")}>
      <ClubSignIn demo={demoMode} persona={await pickedPersona(props)} returnTo={back} />
    </SignInCard>
  );
}
