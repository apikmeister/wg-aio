import type { ReactNode } from "react";
import { PublicPagesShell } from "@/components/public/pages-shell";
import { loadBookingTerms, loadCatalogue } from "@/lib/server/public-data";
import { clubLink, requestLocale } from "@/lib/server/request";

export default async function PublicPagesLayout({ children }: { children: ReactNode }) {
  const locale = await requestLocale();
  const [catalogue, terms] = await Promise.all([loadCatalogue(locale), loadBookingTerms(locale)]);
  return (
    <PublicPagesShell club={await clubLink()} catalogue={catalogue} terms={terms}>
      {children}
    </PublicPagesShell>
  );
}
