import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.credits"))("title") };
}

export default function CreditsPage() {
  const t = useTranslations("public");
  const credits = [t("footer.photos")];
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-10 md:px-6">
      <h1 className="wg-display text-3xl font-semibold text-balance">{t("credits.title")}</h1>
      <ul aria-label={t("credits.list")} className="flex flex-col divide-y divide-separator border-y border-separator">
        {credits.map((text) => (
          <li key={text} className="max-w-prose py-4 text-sm text-pretty text-muted">
            {text}
          </li>
        ))}
      </ul>
    </main>
  );
}
