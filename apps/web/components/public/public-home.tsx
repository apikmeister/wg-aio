"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { BranchesSection } from "@/components/public/branches";
import { Contact } from "@/components/public/contact";
import { EstimateTray } from "@/components/public/estimate-tray";
import type { EstimateLine } from "@/components/public/estimate-tray";
import { GoAhead } from "@/components/public/go-ahead";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { Hero } from "@/components/public/hero";
import { HomeHeader } from "@/components/public/home-header";
import { HowItWorks } from "@/components/public/how-it-works";
import { PriceBay, useTileName } from "@/components/public/price-bay";
import { ServiceTiles } from "@/components/public/service-tiles";
import { Showroom } from "@/components/public/showroom";
import { TrustFigures } from "@/components/public/trust-figures";
import { AlwaysDark } from "@/components/theme";
import { shownSize, useEstimatePicks } from "@/lib/estimate-picks";
import { formatPrice } from "@/lib/format";
import { handoffHref, listTotal, pickedTiles, serviceName, withoutTile } from "@/lib/public-site";
import type {
  ClockNow,
  Loaded,
  PublicBookingTerms,
  PublicBranches,
  PublicCatalogue,
  PublicListings,
} from "@/lib/public-site";

// the page streams in after the browser has already looked for the linked section
function useLandOnSection() {
  useEffect(() => {
    if (window.scrollY === 0 && window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView?.();
    }
  }, []);
}

// Next.js ignores Back to an entry a plain # link made, so give that entry the page's own state
function useBackToSection() {
  useEffect(() => {
    let page: unknown = window.history.state;
    const onHashChange = () => {
      if (window.history.state) page = window.history.state;
      else window.history.replaceState(page, "");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
}

export function PublicHome({
  clubOrigin,
  catalogue,
  branches,
  listings,
  clock,
  terms,
}: {
  clubOrigin: string;
  terms?: Loaded<PublicBookingTerms> | undefined;
  catalogue: Loaded<PublicCatalogue>;
  branches: Loaded<PublicBranches>;
  listings: Loaded<PublicListings>;
  clock: Loaded<ClockNow>;
}) {
  useLandOnSection();
  useBackToSection();
  const t = useTranslations("public.prices");
  const tileName = useTileName();
  const locale = useLocale();
  // only a picked size goes to WG Club
  const { size: picked, choice, pickSize, setChoice } = useEstimatePicks(catalogue.data?.services);
  const size = shownSize(picked);
  const sizeShown = { name: t(`sizes.${size}.name`), picked: picked !== null };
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
    <div id="top" className="relative flex flex-1 flex-col">
      <AlwaysDark />
      <HomeHeader onClub={() => openHandoff(null)} />
      <main className="flex flex-1 flex-col">
        <Hero branches={branches} clock={clock} />
        <TrustFigures catalogue={catalogue} branches={branches} listings={listings} />
        <ServiceTiles services={services} chosen={choice.step} onStep={(step) => setChoice({ ...choice, step })} />
        <PriceBay
          catalogue={catalogue}
          size={size}
          picked={picked}
          onSize={pickSize}
          choice={choice}
          onChoice={setChoice}
          onQuotation={openHandoff}
          onClub={() => openHandoff(null)}
        />
        <HowItWorks />
        <Showroom listings={listings} />
        <BranchesSection branches={branches} clock={clock} />
        <GoAhead
          services={services}
          branches={branches.data?.branches ?? []}
          onClub={() => openHandoff(null)}
          onQuotation={openHandoff}
        />
        <Contact />
      </main>
      {codes.length > 0 && (
        <EstimateTray
          size={sizeShown}
          lines={lines}
          totalSen={totalSen}
          onRemove={remove}
          onBook={() => openHandoff(null)}
        />
      )}
      <HandoffDialog
        terms={terms?.data}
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
              ? { kind: "booking", size: sizeShown, lines, estimate: formatPrice(totalSen, locale) }
              : null
        }
      />
    </div>
  );
}
