import { PublicHome } from "@/components/public/public-home";
import { serverEnv } from "@/lib/server/env";
import {
  loadBookingTerms,
  loadBranches,
  loadCatalogue,
  loadClock,
  loadListings,
  loadPoints,
} from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

export default async function PublicHomePage() {
  const locale = await requestLocale();
  const { origins, demoMode } = serverEnv();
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
      club={{ origin: origins.club, demo: demoMode }}
      catalogue={catalogue}
      branches={branches}
      listings={listings}
      clock={clock}
      terms={terms}
      points={points}
    />
  );
}
