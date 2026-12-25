"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { Button } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { homeColumn } from "@/components/public/home-section";
import { ArrowDownIcon, CalendarIcon, ChatIcon, FilmIcon } from "@/components/public/icons";
import { BranchWhatsApp } from "@/components/public/place-links";
import { localName } from "@/lib/club";
import { quotationServices } from "@/lib/public-site";
import type { CatalogueService, PublicBranch } from "@/lib/public-site";

// every way on is one tap: book, go to the film list, or message a Branch
export function GoAhead({
  services,
  branches,
  onClub,
}: {
  services: CatalogueService[];
  branches: PublicBranch[];
  onClub: () => void;
}) {
  const t = useTranslations("public.goAhead");
  const locale = useLocale();
  const id = useId();
  const byQuotation = quotationServices(services).length > 0;

  return (
    <section aria-labelledby={id} className={`${homeColumn} pt-20 md:pt-28`}>
      <div>
        <h2 id={id} className="wg-display text-2xl leading-tight font-semibold text-balance">
          {t("title")}
        </h2>
        <p className="mt-2 max-w-md text-sm text-pretty text-muted">{t("lead")}</p>
        <ul className="mt-6 grid gap-3 md:grid-cols-3">
          <Way icon={<CalendarIcon />} title={t("clubTitle")} body={t("clubBody")}>
            <Button variant="primary" className="min-h-11 w-full" onPress={onClub}>
              {t("club")}
            </Button>
          </Way>
          {byQuotation && (
            <Way icon={<FilmIcon />} title={t("quotation")} body={t("quotationBody")}>
              <a href="#film" className={`${buttonVariants({ variant: "secondary" })} min-h-11 w-full`}>
                {t("quotationGo")}
                <ArrowDownIcon />
              </a>
            </Way>
          )}
          {branches.length > 0 && (
            <Way icon={<ChatIcon />} title={t("whatsapp")} body={t("whatsappBody")}>
              <div className="flex flex-col gap-2 [&>a]:w-full">
                {branches.map((branch) => (
                  <BranchWhatsApp key={branch.id} branch={branch}>
                    {t("whatsappBranch", { branch: localName(branch.name, locale) })}
                  </BranchWhatsApp>
                ))}
              </div>
            </Way>
          )}
        </ul>
      </div>
    </section>
  );
}

function Way({ icon, title, body, children }: { icon: ReactNode; title: string; body: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-[22px] bg-surface p-5 ring-1 ring-border">
      <span aria-hidden className="text-muted">
        {icon}
      </span>
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm text-pretty text-muted">{body}</p>
      <div className="mt-auto pt-2">{children}</div>
    </li>
  );
}
