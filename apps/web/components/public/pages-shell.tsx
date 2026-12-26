"use client";

import { createContext, useContext, useState } from "react";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { SiteHeader } from "@/components/public/site-header";
import { useEstimate } from "@/components/public/use-estimate";
import { CARS_HREF, handoffHref } from "@/lib/public-site";
import type { ClubLink, Loaded, PublicBookingTerms, PublicCatalogue } from "@/lib/public-site";

const OpenHandoff = createContext<(() => void) | null>(null);

// Book in WG Club from a page under the shell
export function useOpenHandoff() {
  const open = useContext(OpenHandoff);
  if (!open) throw new Error("useOpenHandoff needs PublicPagesShell");
  return open;
}

// the smaller public pages: the site header, one column, and the same hand-off as the home page
export function PublicPagesShell({
  club,
  catalogue,
  terms,
  children,
}: {
  club: ClubLink;
  catalogue: Loaded<PublicCatalogue>;
  terms: Loaded<PublicBookingTerms>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const openHandoff = () => setOpen(true);
  // what was picked on the home page, still kept in the tab
  const { picked, codes, carried } = useEstimate(catalogue.data?.services);
  // the list of cars, the compare table and a car on its own need the width
  const path = usePathname();
  const wide = path === CARS_HREF || path.startsWith(`${CARS_HREF}/`);
  return (
    <OpenHandoff.Provider value={openHandoff}>
      <SiteHeader onClub={openHandoff} />
      <main
        id="main"
        tabIndex={-1}
        className={`mx-auto w-full flex-1 px-4 py-10 md:px-6 ${wide ? "max-w-6xl" : "max-w-3xl"}`}
      >
        {children}
      </main>
      <HandoffDialog
        page="/"
        terms={terms.data}
        isOpen={open}
        onClose={() => setOpen(false)}
        href={handoffHref(club, { size: picked, codes })}
        carried={carried}
      />
    </OpenHandoff.Provider>
  );
}
