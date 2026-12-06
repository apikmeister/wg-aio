import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AdminSignIn } from "@/components/sign-in/admin-sign-in";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import { fetchMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";
import { pickedPersona } from "@/lib/server/request";
import type { PersonaSearch } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("adminTitle") };
}

export default async function AdminSignInPage({ searchParams }: PersonaSearch) {
  // a backend hiccup shouldn't hide the form
  if (await fetchMe("admin").catch(() => null)) redirect("/");
  const t = await getTranslations();
  const { demoMode } = serverEnv();
  return (
    <SignInCard app={t("app.admin")} title={t("signIn.adminTitle")} lead={t("signIn.adminLead")}>
      <AdminSignIn demo={demoMode} persona={await pickedPersona({ searchParams })} />
    </SignInCard>
  );
}
