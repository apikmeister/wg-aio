import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/states";

export default async function MemberHome() {
  const t = await getTranslations("club");
  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("welcome")}</h1>
      <EmptyState title={t("homeEmptyTitle")} body={t("homeEmptyBody")} />
    </>
  );
}
