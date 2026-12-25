import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SavedCars } from "@/components/public/saved-cars";
import { clockNow } from "@/lib/public-site";
import { loadClock, loadListings } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.showroom"))("savedTitle") };
}

export default async function SavedCarsRoute() {
  const [listings, clock] = await Promise.all([loadListings(await requestLocale()), loadClock()]);
  return <SavedCars listings={listings} now={clockNow(clock)} />;
}
