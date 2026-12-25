import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CAR_BODIES } from "@wg/contract/client";
import { CarsPage } from "@/components/public/cars-page";
import { CARS_HREF, clockNow, filtersFrom } from "@/lib/public-site";
import { serverEnv } from "@/lib/server/env";
import { loadClock, loadListings } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("public.showroom");
  const root = serverEnv().origins.root;
  const cars = (await loadListings(await requestLocale())).data?.listings ?? [];
  const forSale = cars.filter((c) => c.status === "available");
  const photo = forSale.find((c) => c.photos[0])?.photos[0];
  const description = t("allLead", { count: forSale.length });
  return {
    title: t("title"),
    description,
    openGraph: {
      type: "website",
      url: new URL(CARS_HREF, root).toString(),
      title: t("title"),
      description,
      ...(photo ? { images: [{ url: new URL(photo.url, root).toString() }] } : {}),
    },
    twitter: { card: photo ? "summary_large_image" : "summary" },
  };
}

export default async function CarsRoute({ searchParams }: Props) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  const [listings, clock] = await Promise.all([loadListings(await requestLocale()), loadClock()]);
  return <CarsPage listings={listings} start={filtersFrom(params, CAR_BODIES)} now={clockNow(clock)} />;
}
