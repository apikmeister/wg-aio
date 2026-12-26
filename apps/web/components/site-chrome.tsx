import { getTranslations } from "next-intl/server";
import { DemoPanel } from "@/components/demo/demo-panel";
import { LanguageSelect } from "@/components/language-select";
import { COMPANIES } from "@/lib/companies";
import { serverEnv } from "@/lib/server/env";

export async function DemoBanner() {
  const t = await getTranslations("demo");
  return (
    <div className="wg-demo-banner relative z-40 flex items-center gap-3 py-1 pr-2 pl-4 text-xs font-semibold">
      <p role="note" className="min-w-0 flex-1 sm:text-center">
        {t("banner")}
      </p>
      <DemoPanel rootOrigin={serverEnv().origins.root} />
    </div>
  );
}

// signed-in people pick their language in Profile, so the menu is only for visitors
// WG Club is one phone-width column, so its footer keeps to it
export async function SiteFooter({ languageMenu, narrow = false }: { languageMenu: boolean; narrow?: boolean }) {
  const t = await getTranslations("footer");
  return (
    <footer className="border-t border-separator px-4 py-6 text-xs text-muted">
      <div
        className={`mx-auto flex flex-col gap-3 ${narrow ? "max-w-md" : "max-w-5xl sm:flex-row sm:items-start sm:justify-between"}`}
      >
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
