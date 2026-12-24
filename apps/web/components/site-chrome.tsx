import { getTranslations } from "next-intl/server";
import { DemoPanel } from "@/components/demo/demo-panel";
import { LanguageSelect } from "@/components/language-select";
import { COMPANIES } from "@/lib/companies";

export async function DemoBanner() {
  const t = await getTranslations("demo");
  return (
    <div className="wg-demo-banner relative z-40 flex items-center gap-3 py-1 pr-2 pl-4 text-xs font-semibold">
      <p role="note" className="min-w-0 flex-1 sm:text-center">
        {t("banner")}
      </p>
      <DemoPanel />
    </div>
  );
}

// signed-in people pick their language in Profile, so the menu is only for visitors
export async function SiteFooter({ languageMenu }: { languageMenu: boolean }) {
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
        {languageMenu && <LanguageSelect />}
      </div>
    </footer>
  );
}
