"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { BranchesSection } from "@/components/public/branches";
import { Contact } from "@/components/public/contact";
import { EstimateTray } from "@/components/public/estimate-tray";
import { GoAhead } from "@/components/public/go-ahead";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { Hero } from "@/components/public/hero";
import { HowItWorks } from "@/components/public/how-it-works";
import { PriceBay } from "@/components/public/price-bay";
import { ReferralNote } from "@/components/public/referral-note";
import { ServiceTiles } from "@/components/public/service-tiles";
import { SharedPoints } from "@/components/public/shared-points";
import { SiteHeader } from "@/components/public/site-header";
import { Showroom } from "@/components/public/showroom";
import { TrustFigures } from "@/components/public/trust-figures";
import { useEstimate } from "@/components/public/use-estimate";
import { clockNow, handoffHref, serviceName } from "@/lib/public-site";
import type {
  ClubLink,
  ClockNow,
  Loaded,
  PublicBookingTerms,
  PublicBranches,
  PublicCatalogue,
  PublicListings,
  PublicPoints,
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
  club,
  catalogue,
  branches,
  listings,
  clock,
  terms,
  points,
}: {
  club: ClubLink;
  terms?: Loaded<PublicBookingTerms> | undefined;
  catalogue: Loaded<PublicCatalogue>;
  branches: Loaded<PublicBranches>;
  listings: Loaded<PublicListings>;
  clock: Loaded<ClockNow>;
  points: Loaded<PublicPoints>;
}) {
  useLandOnSection();
  useBackToSection();
  const locale = useLocale();
  const { picked, size, choice, pickSize, setChoice, codes, ...estimate } = useEstimate(catalogue.data?.services);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [findCar, setFindCar] = useState(false);
  // set when a film Service's "Get a quote" opened the dialog, rather than Book
  const [quotationFor, setQuotationFor] = useState<string | null>(null);
  const openHandoff = (quotation: string | null) => {
    setQuotationFor(quotation);
    setDialogOpen(true);
  };

  const services = catalogue.data?.services ?? [];
  const quotationName = quotationFor && serviceName(services, quotationFor, locale);

  return (
    <div id="top" className="relative flex flex-1 flex-col">
      <SiteHeader home onClub={() => openHandoff(null)} />
      {club.referral && <ReferralNote code={club.referral} href={handoffHref(club, "referral")} />}
      <main id="main" tabIndex={-1} className="flex flex-1 flex-col">
        <Hero
          branches={branches}
          clock={clock}
          services={services}
          onSize={pickSize}
          onFindCar={() => setFindCar(true)}
        />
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
          branches={branches.data?.branches ?? []}
          findCar={findCar}
          onFindCar={setFindCar}
        />
        <HowItWorks />
        <SharedPoints
          rules={points.data}
          cars={listings.data?.listings ?? []}
          services={services}
          size={size}
          onClub={() => openHandoff(null)}
        />
        <Showroom listings={listings} now={clockNow(clock)} />
        <BranchesSection branches={branches} clock={clock} />
        <GoAhead services={services} estimate={estimate.carried} onClub={() => openHandoff(null)} />
        <Contact />
      </main>
      {codes.length > 0 && (
        <EstimateTray
          size={estimate.sizeShown}
          lines={estimate.lines}
          total={estimate.total}
          onRemove={estimate.remove}
          onBook={() => openHandoff(null)}
        />
      )}
      <HandoffDialog
        terms={terms?.data}
        isOpen={dialogOpen}
        onClose={() => setDialogOpen(false)}
        // only a picked size goes to WG Club
        href={handoffHref(club, quotationFor && quotationName ? { quotation: quotationFor } : { size: picked, codes })}
        carried={quotationFor && quotationName ? { kind: "quotation", service: quotationName } : estimate.carried}
      />
    </div>
  );
}
