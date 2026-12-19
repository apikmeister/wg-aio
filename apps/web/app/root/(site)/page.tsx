import { PublicHome } from "@/components/public/public-home";
import { serverEnv } from "@/lib/server/env";
import { loadBranches, loadCatalogue, loadClock, loadListings } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

export default async function PublicHomePage() {
  const locale = await requestLocale();
  const [catalogue, branches, listings, clock] = await Promise.all([
    loadCatalogue(locale),
    loadBranches(locale),
    loadListings(locale),
    loadClock(),
  ]);
  const { origins } = serverEnv();
  return (
    <PublicHome
      rootOrigin={origins.root}
      clubOrigin={origins.club}
      catalogue={catalogue}
      branches={branches}
      listings={listings}
      clock={clock}
    />
  );
}
