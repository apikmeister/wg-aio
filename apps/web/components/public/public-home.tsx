"use client";

import { useState } from "react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { BranchesSection } from "@/components/public/branches";
import { Contact } from "@/components/public/contact";
import { EstimateTray } from "@/components/public/estimate-tray";
import type { EstimateLine } from "@/components/public/estimate-tray";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { PriceBay } from "@/components/public/price-bay";
import { Showroom } from "@/components/public/showroom";
import { SiteHeader } from "@/components/public/site-header";
import { localName } from "@/lib/club";
import { formatPrice } from "@/lib/format";
import type { SizeClass } from "@/lib/handoff";
import { NO_CHOICE, chosenPicks, handoffHref, listTotal, withoutPick } from "@/lib/public-site";
import type {
  Choice,
  ClockNow,
  Loaded,
  Pick,
  PublicBranches,
  PublicCatalogue,
  PublicListings,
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
  const tTray = useTranslations("public.tray");
  const locale = useLocale();
  // prices show for Medium until the visitor picks a size, but only a picked size goes to WG Club
  const [picked, setPicked] = useState<SizeClass | null>(null);
  const size = picked ?? "M";
  const shownSize = { name: t(`sizes.${size}.name`), picked: picked !== null };
  const [choice, setChoice] = useState<Choice>(NO_CHOICE);
  const [handoff, setHandoff] = useState(false);
  const [quote, setQuote] = useState<string | null>(null);
  const handOff = (to: string | null) => {
    setQuote(to);
    setHandoff(true);
  };

  const services = catalogue.data?.services ?? [];
  const quoted = services.find((s) => s.code === quote);
  const picks = chosenPicks(services, choice, size);
  const codes = picks.flatMap((p) => p.codes);
  const tileName = (p: Pick) => {
    if (p.kind === "extra") return t(`extras.${p.id}`);
    const step = t(`steps.${p.id}.name`);
    return p.polish ? tTray("withSwirls", { step, swirls: t(p.polish === "fine_polish" ? "deep" : "light") }) : step;
  };
  const lines: EstimateLine[] = picks.map((p) => ({
    key: p.id,
    name: tileName(p),
    services: p.codes.map((code) => localName(services.find((s) => s.code === code)!.name, locale)).join(" + "),
    priceSen: listTotal(services, p.codes, size),
  }));
  const totalSen = listTotal(services, codes, size);
  const remove = (key: string) => {
    const pick = picks.find((p) => p.id === key);
    if (pick) setChoice(withoutPick(choice, pick));
  };

  return (
    <div id="top" className="flex flex-1 flex-col">
      <SiteHeader onClub={() => handOff(null)} />
      <main className="flex flex-1 flex-col">
        <Hero />
        <PriceBay
          catalogue={catalogue}
          size={size}
          picked={picked}
          onSize={setPicked}
          choice={choice}
          onChoice={setChoice}
          onQuote={handOff}
          onClub={() => handOff(null)}
        />
        <BranchesSection branches={branches} clock={clock} />
        <Showroom listings={listings} />
        <Contact branches={branches} />
      </main>
      {codes.length > 0 && (
        <EstimateTray
          size={shownSize}
          lines={lines}
          totalSen={totalSen}
          onRemove={remove}
          onBook={() => handOff(null)}
        />
      )}
      <HandoffDialog
        isOpen={handoff}
        onClose={() => setHandoff(false)}
        href={handoffHref(clubOrigin, quoted ? { quote: quoted.code } : { size: picked, codes })}
        carried={
          quoted
            ? { kind: "quote", service: localName(quoted.name, locale) }
            : codes.length > 0
              ? { kind: "booking", size: shownSize, lines, estimate: formatPrice(totalSen, locale) }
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
    <section className="dark wg-dark relative overflow-hidden border-b border-white/10 bg-background text-foreground">
      <div role="img" aria-label={t("photo")} className="h-[64svh] min-h-[28rem] w-full bg-surface" />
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
