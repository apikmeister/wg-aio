"use client";

import { useState } from "react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { BranchesSection } from "@/components/public/branches";
import { Contact } from "@/components/public/contact";
import { EstimateTray } from "@/components/public/estimate-tray";
import type { EstimateLine } from "@/components/public/estimate-tray";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { PriceBay, useTileName } from "@/components/public/price-bay";
import { Showroom } from "@/components/public/showroom";
import { ServiceTiles } from "@/components/public/service-tiles";
import { SiteHeader } from "@/components/public/site-header";
import { TrustFigures } from "@/components/public/trust-figures";
import { formatPrice } from "@/lib/format";
import type { SizeClass } from "@/lib/handoff";
import { formatClockTime, formatWeekday, soonestOpening } from "@/lib/opening";
import { NO_CHOICE, handoffHref, listTotal, pickedTiles, serviceName, withoutTile } from "@/lib/public-site";
import type { Choice, ClockNow, Loaded, PublicBranches, PublicCatalogue, PublicListings } from "@/lib/public-site";

export function PublicHome({
  rootOrigin,
  clubOrigin,
  catalogue,
  branches,
  listings,
  clock,
}: {
  rootOrigin: string;
  clubOrigin: string;
  catalogue: Loaded<PublicCatalogue>;
  branches: Loaded<PublicBranches>;
  listings: Loaded<PublicListings>;
  clock: Loaded<ClockNow>;
}) {
  const t = useTranslations("public.prices");
  const tileName = useTileName();
  const locale = useLocale();
  // prices show for Medium until the visitor picks a size, but only a picked size goes to WG Club
  const [picked, setPicked] = useState<SizeClass | null>(null);
  const size = picked ?? "M";
  const shownSize = { name: t(`sizes.${size}.name`), picked: picked !== null };
  const [choice, setChoice] = useState<Choice>(NO_CHOICE);
  const [dialogOpen, setDialogOpen] = useState(false);
  // set when a film Service's "Get a quote" opened the dialog, rather than Book
  const [quotationFor, setQuotationFor] = useState<string | null>(null);
  const openHandoff = (quotation: string | null) => {
    setQuotationFor(quotation);
    setDialogOpen(true);
  };

  const services = catalogue.data?.services ?? [];
  const quotationName = quotationFor && serviceName(services, quotationFor, locale);
  const tiles = pickedTiles(services, choice, size);
  const codes = tiles.flatMap((tile) => tile.codes);
  const lines: EstimateLine[] = tiles.map((tile) => ({
    key: tile.id,
    name: tileName(tile),
    services: tile.codes.map((code) => serviceName(services, code, locale) ?? code).join(" + "),
    priceSen: listTotal(services, tile.codes, size),
  }));
  const totalSen = listTotal(services, codes, size);
  const remove = (key: string) => {
    const tile = tiles.find((p) => p.id === key);
    if (tile) setChoice(withoutTile(choice, tile));
  };

  return (
    <div id="top" className="flex flex-1 flex-col">
      <SiteHeader onClub={() => openHandoff(null)} />
      <main className="flex flex-1 flex-col">
        <Hero branches={branches} clock={clock} />
        <TrustFigures catalogue={catalogue} branches={branches} listings={listings} />
        <ServiceTiles services={services} chosen={choice.step} onStep={(step) => setChoice({ ...choice, step })} />
        <PriceBay
          catalogue={catalogue}
          size={size}
          picked={picked}
          onSize={setPicked}
          choice={choice}
          onChoice={setChoice}
          onQuotation={openHandoff}
          onClub={() => openHandoff(null)}
        />
        <BranchesSection branches={branches} clock={clock} />
        <Showroom listings={listings} rootOrigin={rootOrigin} />
        <Contact />
      </main>
      {codes.length > 0 && (
        <EstimateTray
          size={shownSize}
          lines={lines}
          totalSen={totalSen}
          onRemove={remove}
          onBook={() => openHandoff(null)}
        />
      )}
      <HandoffDialog
        isOpen={dialogOpen}
        onClose={() => setDialogOpen(false)}
        href={handoffHref(
          clubOrigin,
          quotationFor && quotationName ? { quotation: quotationFor } : { size: picked, codes },
        )}
        carried={
          quotationFor && quotationName
            ? { kind: "quotation", service: quotationName }
            : codes.length > 0
              ? { kind: "booking", size: shownSize, lines, estimate: formatPrice(totalSen, locale) }
              : null
        }
      />
    </div>
  );
}

// the place names, then whether any Branch is open by the same rule as the cards
function usePlacesLine(branches: Loaded<PublicBranches>, clock: Loaded<ClockNow>) {
  const t = useTranslations("public.hero");
  const locale = useLocale();
  const places = t("placeNames");
  const all = branches.data?.branches ?? [];
  if (all.length === 0 || !clock.data) return t("places");
  const next = soonestOpening(all, clock.data.now);
  if (!next) return t("places");
  if (next.open) return t("openNow", { places });
  const time = formatClockTime(next.at, locale);
  if (next.inDays === 0) return t("opensToday", { places, time });
  if (next.inDays === 1) return t("opensTomorrow", { places, time });
  return t("opensOn", { places, day: formatWeekday(next.day, locale), time });
}

function Places({ branches, clock }: { branches: Loaded<PublicBranches>; clock: Loaded<ClockNow> }) {
  return (
    <a
      href="#branches"
      className="mt-2 inline-flex min-h-11 max-w-xl items-center text-base text-pretty text-white/85 underline-offset-4 hover:underline"
    >
      {usePlacesLine(branches, clock)}
    </a>
  );
}

// the first of the two dark moments: a real, credited WG photo goes in the slot
function Hero({ branches, clock }: { branches: Loaded<PublicBranches>; clock: Loaded<ClockNow> }) {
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
          <Places branches={branches} clock={clock} />
          <div className="mt-6 flex flex-wrap gap-3">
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
