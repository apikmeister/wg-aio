import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CAR_BODIES } from "@wg/contract/client";
import { CarsPage } from "@/components/public/cars-page";
import { filtersFrom } from "@/lib/public-site";
import { loadListings } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.showroom"))("title") };
}

export default async function CarsRoute({ searchParams }: Props) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") params.set(key, value);
  }
  return <CarsPage listings={await loadListings(await requestLocale())} start={filtersFrom(params, CAR_BODIES)} />;
}
