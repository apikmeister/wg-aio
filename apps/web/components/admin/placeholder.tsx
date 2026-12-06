import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/states";

// stands in for a screen a later build fills
export async function PlaceholderScreen({ label }: { label: string }) {
  const t = await getTranslations();
  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t(`nav.${label}` as "nav.profile")}</h1>
      <EmptyState title={t("states.emptyTitle")} body={t("states.emptyBody")} />
    </>
  );
}
