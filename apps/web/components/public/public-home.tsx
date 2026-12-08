"use client";

import { useState } from "react";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { SiteHeader } from "@/components/public/site-header";
import type { ClockNow, Loaded, PublicBranches, PublicCatalogue, PublicListings } from "@/lib/public-site";

export function PublicHome({
  clubOrigin,
}: {
  clubOrigin: string;
  catalogue: Loaded<PublicCatalogue>;
  branches: Loaded<PublicBranches>;
  listings: Loaded<PublicListings>;
  clock: Loaded<ClockNow>;
}) {
  const [handoff, setHandoff] = useState(false);

  return (
    <div id="top" className="flex flex-1 flex-col">
      <SiteHeader onClub={() => setHandoff(true)} />
      <main className="flex flex-1 flex-col">
        <Hero />
      </main>
      <HandoffDialog
        isOpen={handoff}
        onClose={() => setHandoff(false)}
        href={`${clubOrigin}/book`}
        carried={null}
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
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-black/75 via-black/40 to-transparent" />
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
