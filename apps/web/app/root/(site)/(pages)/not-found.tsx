import { buttonVariants } from "@heroui/styles";
import { getTranslations } from "next-intl/server";
import { NotFoundPage } from "@/components/not-found";
import { BranchWhatsApp } from "@/components/public/place-links";
import { localName } from "@/lib/club";
import { HOME_SECTIONS, sectionHref } from "@/lib/public-site";
import { loadBranches } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

export default async function PublicNotFound() {
  const locale = await requestLocale();
  const t = await getTranslations();
  const { data } = await loadBranches(locale);
  const branches = data?.branches ?? [];
  return (
    <NotFoundPage title={t("states.notFoundTitle")} body={t("states.notFoundBody")}>
      <nav aria-label={t("states.waysOn")} className="flex w-full flex-col gap-2">
        <h2 className="text-sm font-semibold">{t("states.waysOn")}</h2>
        <ul className="grid gap-2 sm:grid-cols-3">
          {HOME_SECTIONS.map(([target, key]) => (
            <li key={target}>
              <a
                href={sectionHref(target, "/")}
                className={`${buttonVariants({ variant: "secondary" })} min-h-11 w-full`}
              >
                {t(`public.nav.${key}`)}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {branches.length > 0 && (
        <div className="flex w-full flex-col gap-2">
          <h2 className="text-sm font-semibold">{t("states.askBranch")}</h2>
          <div className="flex flex-wrap gap-2">
            {branches.map((branch) => (
              <BranchWhatsApp key={branch.id} branch={branch}>
                {t("public.goAhead.whatsappBranch", { branch: localName(branch.name, locale) })}
              </BranchWhatsApp>
            ))}
          </div>
        </div>
      )}
    </NotFoundPage>
  );
}
