import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ListingPage } from "@/components/public/listing-page";
import { problemInfo } from "@/lib/api/problem";
import { serverEnv } from "@/lib/server/env";
import { loadListing } from "@/lib/server/public-data";
import { requestLocale } from "@/lib/server/request";
import { isUuid } from "@/lib/uuid";

type Props = { params: Promise<{ id: string }> };

async function load({ params }: Props) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const listing = await loadListing(await requestLocale(), id);
  // drafts and unknown ids are both a 404 from the backend
  if (problemInfo(listing.problem).slug === "not-found") notFound();
  return listing;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const listing = await load(props);
  return { title: listing.data?.title ?? (await getTranslations("public.showroom"))("title") };
}

export default async function ListingRoute(props: Props) {
  return <ListingPage listing={await load(props)} siteOrigin={serverEnv().origins.root} />;
}
