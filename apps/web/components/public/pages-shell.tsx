"use client";

import { createContext, useContext, useState } from "react";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { HandoffDialog } from "@/components/public/handoff-dialog";
import { SiteHeader } from "@/components/public/site-header";
import { CARS_HREF, SAVED_HREF, handoffHref } from "@/lib/public-site";

const OpenHandoff = createContext<(() => void) | null>(null);

// Book in WG Club from a page under the shell
export function useOpenHandoff() {
  const open = useContext(OpenHandoff);
  if (!open) throw new Error("useOpenHandoff needs PublicPagesShell");
  return open;
}

// the smaller public pages: the site header, one column, and the same hand-off as the home page
export function PublicPagesShell({ clubOrigin, children }: { clubOrigin: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openHandoff = () => setOpen(true);
  // the list of cars and the compare table need the width
  const path = usePathname();
  const wide = path === CARS_HREF || path === SAVED_HREF;
  return (
    <OpenHandoff.Provider value={openHandoff}>
      <SiteHeader onClub={openHandoff} />
      <main className={`mx-auto w-full flex-1 px-4 py-10 md:px-6 ${wide ? "max-w-6xl" : "max-w-3xl"}`}>{children}</main>
      <HandoffDialog
        isOpen={open}
        onClose={() => setOpen(false)}
        href={handoffHref(clubOrigin, { size: null, codes: [] })}
        carried={null}
      />
    </OpenHandoff.Provider>
  );
}
