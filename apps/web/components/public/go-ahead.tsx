"use client";

import { useId, useState } from "react";
import { Button, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { BranchWhatsApp } from "@/components/public/branches";
import { homeColumn } from "@/components/public/home-section";
import { CalendarIcon, ChatIcon, FilmIcon } from "@/components/public/icons";
import { QuotationList } from "@/components/public/quotation-list";
import { localName } from "@/lib/club";
import { quotationServices } from "@/lib/public-site";
import type { CatalogueService, PublicBranch } from "@/lib/public-site";

type Way = "club" | "quotation" | "whatsapp";
const ICONS = { club: CalendarIcon, quotation: FilmIcon, whatsapp: ChatIcon };

// three ways on from the page; one that has nothing to lead to isn't offered
export function GoAhead({
  services,
  branches,
  onClub,
  onQuotation,
}: {
  services: CatalogueService[];
  branches: PublicBranch[];
  onClub: () => void;
  onQuotation: (code: string) => void;
}) {
  const t = useTranslations("public.goAhead");
  const locale = useLocale();
  const id = useId();
  const [way, setWay] = useState<Way>("club");
  const byQuotation = quotationServices(services);
  const ways: Way[] = [
    "club",
    ...(byQuotation.length > 0 ? (["quotation"] as const) : []),
    ...(branches.length > 0 ? (["whatsapp"] as const) : []),
  ];

  return (
    <section aria-labelledby={id} className={`${homeColumn} pt-3`}>
      <div className="grid gap-6 rounded-[22px] bg-surface p-5 ring-1 ring-white/5 md:grid-cols-[1fr_1.5fr] md:p-8">
        <div>
          <h2 id={id} className="wg-display text-2xl leading-tight font-semibold text-balance">
            {t("title")}
          </h2>
          <p className="mt-2 max-w-sm text-sm text-pretty text-muted">{t("lead")}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <ToggleButtonGroup
            aria-label={t("ways")}
            selectionMode="single"
            disallowEmptySelection
            fullWidth
            selectedKeys={[way]}
            onSelectionChange={(keys) => {
              const picked = ways.find((w) => keys.has(w));
              if (picked) setWay(picked);
            }}
            className="items-stretch gap-2"
          >
            {ways.map((key) => {
              const Icon = ICONS[key];
              return (
                <ToggleButton
                  key={key}
                  id={key}
                  className="h-auto min-h-18 min-w-0 flex-1 flex-col gap-1.5 self-stretch rounded-2xl border-0 bg-white/[0.06] px-2 py-3 text-center text-xs leading-tight whitespace-normal data-[selected=true]:bg-foreground data-[selected=true]:text-background md:h-auto"
                >
                  <Icon />
                  {t(key)}
                </ToggleButton>
              );
            })}
          </ToggleButtonGroup>
          <p className="text-sm text-pretty text-muted">{t(`${way}Body`)}</p>
          {way === "club" && (
            <Button variant="primary" className="min-h-11" onPress={onClub}>
              {t("club")}
            </Button>
          )}
          {way === "quotation" && <QuotationList services={byQuotation} onQuotation={onQuotation} />}
          {way === "whatsapp" && (
            <div className="flex flex-wrap gap-2">
              {branches.map((branch) => (
                <BranchWhatsApp key={branch.id} branch={branch} primary>
                  {t("whatsappBranch", { branch: localName(branch.name, locale) })}
                </BranchWhatsApp>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
