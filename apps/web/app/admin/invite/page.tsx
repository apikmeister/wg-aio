import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PasswordFromLink } from "@/components/sign-in/password-from-link";
import { SignInCard } from "@/components/sign-in/sign-in-card";
import { linkToken } from "@/lib/server/request";
import type { LinkSearch } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("signInHelp"))("inviteTitle") };
}

export default async function InvitePage(props: LinkSearch) {
  const t = await getTranslations();
  return (
    <SignInCard
      app={t("app.admin")}
      marks={["detailing", "wheelersgate"]}
      title={t("signInHelp.inviteTitle")}
      lead={t("signInHelp.inviteLead")}
    >
      <PasswordFromLink kind="invite" site="admin" token={await linkToken(props)} />
    </SignInCard>
  );
}
