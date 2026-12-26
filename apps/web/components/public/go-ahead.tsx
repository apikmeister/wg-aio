"use client";

import { useId } from "react";
import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { SizeLine } from "@/components/public/estimate-tray";
import type { CarriedOver } from "@/components/public/handoff-dialog";
import { homeColumn } from "@/components/public/home-section";
import { ArrowUpIcon } from "@/components/public/icons";
import { quotationServices } from "@/lib/public-site";
import type { CatalogueService } from "@/lib/public-site";

// the page ends on booking, with what's been picked so far
export function GoAhead({
  services,
  estimate,
  onClub,
}: {
  services: CatalogueService[];
  estimate: CarriedOver | null;
  onClub: () => void;
}) {
  const t = useTranslations("public.goAhead");
  const tHandoff = useTranslations("public.handoff");
  const id = useId();
  const picks = estimate?.kind === "booking" ? estimate : null;

  return (
    <section aria-labelledby={id} className={`${homeColumn} pt-20 md:pt-28`}>
      <div className="flex flex-col gap-8 rounded-[22px] bg-surface p-6 ring-1 ring-border md:flex-row md:items-end md:justify-between md:p-10">
        <div className="min-w-0">
          <h2 id={id} className="wg-display text-2xl leading-tight font-semibold text-balance md:text-4xl">
            {t("title")}
          </h2>
          {picks ? (
            <div className="mt-4 flex flex-col gap-1">
              <SizeLine size={picks.size} />
              <ul>
                {picks.lines.map((line) => (
                  <li key={line.key}>{line.name}</li>
                ))}
              </ul>
              <p className="wg-display mt-1 text-xl font-semibold tabular-nums">
                {tHandoff("estimate", { total: picks.estimate })}
              </p>
            </div>
          ) : (
            <p className="mt-2 max-w-md text-pretty text-muted">{t("body")}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2">
          <Button variant="primary" size="lg" className="min-h-12 max-md:w-full" onPress={onClub}>
            {t("club")}
          </Button>
          {quotationServices(services).length > 0 && (
            <a
              href="#film"
              className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"
            >
              {t("quotation")}
              <ArrowUpIcon size={16} />
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
