import { PublicHome } from "@/components/public/public-home";
import {
  loadBookingTerms,
  loadBranches,
  loadCatalogue,
  loadClock,
  loadListings,
  loadPoints,
} from "@/lib/server/public-data";
import { clubLink, requestLocale } from "@/lib/server/request";

export default async function PublicHomePage({ searchParams }: { searchParams: Promise<{ ref?: string | string[] }> }) {
  const locale = await requestLocale();
  // the cookie for it is only set on this same response
  const club = await clubLink((await searchParams).ref);
  const [catalogue, branches, listings, clock, terms, points] = await Promise.all([
    loadCatalogue(locale),
    loadBranches(locale),
    loadListings(locale),
    loadClock(),
    loadBookingTerms(locale),
    loadPoints(locale),
  ]);
  return (
    <PublicHome
      club={club}
      catalogue={catalogue}
      branches={branches}
      listings={listings}
      clock={clock}
      terms={terms}
      points={points}
    />
  );
}
