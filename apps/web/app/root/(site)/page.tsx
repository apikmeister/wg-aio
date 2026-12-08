import { getLocale } from "next-intl/server";
import { PublicHome } from "@/components/public/public-home";
import { isLocale } from "@/lib/prefs";
import { serverEnv } from "@/lib/server/env";
import { loadBranches, loadCatalogue, loadClock, loadListings } from "@/lib/server/public-data";

export default async function PublicHomePage() {
  const wanted = await getLocale();
  const locale = isLocale(wanted) ? wanted : "en";
  const [catalogue, branches, listings, clock] = await Promise.all([
    loadCatalogue(locale),
    loadBranches(locale),
    loadListings(locale),
    loadClock(),
  ]);
  return (
    <PublicHome
      clubOrigin={serverEnv().origins.club}
      catalogue={catalogue}
      branches={branches}
      listings={listings}
      clock={clock}
    />
  );
}
