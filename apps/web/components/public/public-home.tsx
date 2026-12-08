"use client";

import { useState } from "react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { BranchesSection } from "@/components/public/branches";
import { Contact } from "@/components/public/contact";
import { EstimateTray } from "@/components/public/estimate-tray";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { PriceBay } from "@/components/public/price-bay";
import { Showroom } from "@/components/public/showroom";
import { SiteHeader } from "@/components/public/site-header";
import { localName } from "@/lib/club";
import { formatPrice } from "@/lib/format";
import { NO_CHOICE, chosenCodes, handoffHref, listTotal, priceOf } from "@/lib/public-site";
import type {
  Choice,
  ClockNow,
  Loaded,
  PublicBranches,
  PublicCatalogue,
  PublicListings,
  SizeClass,
} from "@/lib/public-site";

export function PublicHome({
  clubOrigin,
  catalogue,
  branches,
  listings,
  clock,
}: {
  clubOrigin: string;
  catalogue: Loaded<PublicCatalogue>;
  branches: Loaded<PublicBranches>;
  listings: Loaded<PublicListings>;
  clock: Loaded<ClockNow>;
}) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  const [size, setSize] = useState<SizeClass>("M");
  const [choice, setChoice] = useState<Choice>(NO_CHOICE);
  const [handoff, setHandoff] = useState(false);

  const services = catalogue.data?.services ?? [];
  const codes = chosenCodes(services, choice, size);
  const lines = codes.map((code) => ({
    code,
    name: localName(services.find((s) => s.code === code)!.name, locale),
    priceSen: priceOf(services, code, size)!,
  }));
  const totalSen = listTotal(services, codes, size);

  return (
    <div id="top" className={`flex flex-1 flex-col ${codes.length > 0 ? "pb-32" : ""}`}>
      <SiteHeader onClub={() => setHandoff(true)} />
      <main className="flex flex-1 flex-col">
        <Hero />
        <PriceBay
          catalogue={catalogue}
          size={size}
          onSize={setSize}
          choice={choice}
          onChoice={setChoice}
          quoteHref={new URL("/quotes/new", clubOrigin).toString()}
          onClub={() => setHandoff(true)}
        />
        <BranchesSection branches={branches} clock={clock} />
        <Showroom listings={listings} />
        <Contact branches={branches} />
      </main>
      {codes.length > 0 && (
        <EstimateTray
          size={size}
          lines={lines}
          totalSen={totalSen}
          onClear={() => setChoice(NO_CHOICE)}
          onBook={() => setHandoff(true)}
        />
      )}
      <HandoffDialog
        isOpen={handoff}
        onClose={() => setHandoff(false)}
        href={handoffHref(clubOrigin, size, codes)}
        carried={
          codes.length > 0
            ? {
                size: t(`sizes.${size}.name`),
                services: lines.map((l) => l.name),
                estimate: formatPrice(totalSen, locale),
              }
            : null
        }
      />
    </div>
  );
}

// the first of the two dark moments: a real, credited WG photo goes in the slot
function Hero() {
  const t = useTranslations("public.hero");
  const tApp = useTranslations("app");
  return (
    <section className="dark wg-dark relative overflow-hidden border-b border-white/10 bg-[#0b0b0c] text-[#efebe2]">
      <div role="img" aria-label={t("photo")} className="h-[64svh] min-h-[28rem] w-full bg-[#151517]" />
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-black/75 via-black/40 to-transparent"
      />
      <div className="absolute inset-x-0 bottom-0">
        <div className="mx-auto max-w-6xl px-4 pb-12 md:px-6">
          <h1 className="wg-display max-w-3xl text-4xl leading-[1.04] font-semibold text-balance md:text-6xl">
            {tApp("rootTagline")}
          </h1>
          <p className="mt-4 max-w-xl text-base text-pretty text-white/85">{t("places")}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#prices" className={buttonVariants({ variant: "primary", size: "lg" })}>
              {t("seePrices")}
            </a>
            <a
              href="#showroom"
              className="inline-flex h-11 items-center rounded-[var(--radius)] px-5 text-sm font-medium ring-1 ring-white/30 transition-colors ring-inset hover:bg-white/10"
            >
              {t("carsForSale")}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
