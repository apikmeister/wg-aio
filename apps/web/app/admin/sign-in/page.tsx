import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AdminSignIn } from "@/components/sign-in/admin-sign-in";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import { fetchMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("signIn");
  return { title: t("adminTitle") };
}

export default async function AdminSignInPage() {
  // a backend hiccup shouldn't hide the form
  if (await fetchMe("admin").catch(() => null)) redirect("/");
  const t = await getTranslations();
  return (
    <SignInCard app={t("app.admin")} title={t("signIn.adminTitle")} lead={t("signIn.adminLead")}>
      <AdminSignIn />
    </SignInCard>
  );
}
