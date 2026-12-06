import { getTranslations } from "next-intl/server";
import { LanguageSelect } from "@/components/language-select";

// the legal names, never translated
export const COMPANIES = ["WG Detailing Sdn Bhd", "Wheelersgate Automotives (M) Sdn Bhd"] as const;

export async function DemoBanner() {
  const t = await getTranslations("demo");
  return (
    <div role="note" className="wg-demo-banner px-4 py-1.5 text-center text-xs font-semibold">
      {t("banner")}
    </div>
  );
}

export async function SiteFooter() {
  const t = await getTranslations("footer");
  return (
    <footer className="border-t border-separator px-4 py-6 text-xs text-muted">
      <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <p className="font-medium text-foreground">{t("credit")}</p>
          <p>
            <span className="sr-only">{t("companies")}: </span>
            {COMPANIES.join(" · ")}
          </p>
        </div>
        <LanguageSelect />
      </div>
    </footer>
  );
}
