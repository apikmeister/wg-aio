import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.credits"))("title") };
}

export default function CreditsPage() {
  const t = useTranslations("public");
  const credits = [
    [t("credits.photos"), t("footer.photos")],
    // no hero photo has been picked, so nothing is credited for it
    [t("credits.hero"), t("credits.heroNone")],
    [t("credits.type"), t("credits.typeBody")],
  ];
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10 md:px-6">
      <h1 className="wg-display text-3xl font-semibold text-balance">{t("credits.title")}</h1>
      <ul aria-label={t("credits.list")} className="flex flex-col divide-y divide-separator border-y border-separator">
        {credits.map(([label, text]) => (
          <li key={label} className="flex flex-col gap-1 py-4 sm:flex-row sm:gap-6">
            <p className="shrink-0 text-sm font-medium sm:w-44">{label}</p>
            <p className="max-w-prose text-sm text-pretty text-muted">{text}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
