import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PasswordFromLink } from "@/components/sign-in/password-from-link";
import type { CardText } from "@/components/sign-in/sign-in-card";
import { linkToken } from "@/lib/server/request";
import type { LinkSearch } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("signInHelp"))("resetTitle") };
}

export default async function ResetPage(props: LinkSearch) {
  const t = await getTranslations();
  const card: CardText = {
    app: t("app.admin"),
    marks: ["detailing", "wheelersgate"],
    title: t("signInHelp.resetTitle"),
    lead: t("signInHelp.resetLead"),
  };
  return <PasswordFromLink kind="reset" site="admin" token={await linkToken(props)} card={card} />;
}
