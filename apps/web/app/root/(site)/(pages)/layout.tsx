import type { ReactNode } from "react";
import { PublicPagesShell } from "@/components/public/pages-shell";
import { serverEnv } from "@/lib/server/env";
import { loadBookingTerms, loadCatalogue } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

export default async function PublicPagesLayout({ children }: { children: ReactNode }) {
  const { origins, demoMode } = serverEnv();
  const locale = await requestLocale();
  const [catalogue, terms] = await Promise.all([loadCatalogue(locale), loadBookingTerms(locale)]);
  return (
    <PublicPagesShell club={{ origin: origins.club, demo: demoMode }} catalogue={catalogue} terms={terms}>
      {children}
    </PublicPagesShell>
  );
}
