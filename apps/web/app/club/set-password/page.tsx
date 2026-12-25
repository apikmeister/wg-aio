import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PasswordFromLink } from "@/components/sign-in/password-from-link";
import { linkToken } from "@/lib/server/request";
import type { LinkSearch } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("signInHelp"))("clubResetTitle") };
}

export default async function SetPasswordPage(props: LinkSearch) {
  const t = await getTranslations();
  const card = { app: t("app.club"), title: t("signInHelp.clubResetTitle"), lead: t("signInHelp.clubResetLead") };
  return <PasswordFromLink kind="reset" site="club" token={await linkToken(props)} card={card} />;
}
