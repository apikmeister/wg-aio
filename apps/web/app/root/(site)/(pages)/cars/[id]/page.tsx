import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ListingPage } from "@/components/public/listing-page";
import { problemInfo } from "@/lib/api/problem";
import { formatCount, formatPrice } from "@/lib/format";
import { clockNow, listingLink, similarCars } from "@/lib/public-site";
import { serverEnv } from "@/lib/server/env";
import { loadClock, loadListing, loadListings } from "@/lib/server/public-data";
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

// what WhatsApp and other apps show when someone shares the link
export async function generateMetadata(props: Props): Promise<Metadata> {
  const car = (await load(props)).data;
  const t = await getTranslations("public.showroom");
  if (!car) return { title: t("title") };
  const tCar = await getTranslations("car");
  const locale = await requestLocale();
  const root = serverEnv().origins.root;
  const price = formatPrice(car.priceSen, locale);
  const description = [
    car.status === "available" ? null : t(`statuses.${car.status}`),
    tCar("km", { km: formatCount(car.mileageKm, locale) }),
    tCar(`gearboxes.${car.transmission}`),
    car.specs.fuel && tCar(`fuels.${car.specs.fuel}`),
    car.showroom?.name,
  ]
    .filter(Boolean)
    .join(" · ");
  const photo = car.photos[0];
  return {
    title: car.title,
    description,
    openGraph: {
      type: "website",
      url: listingLink(root, car.id),
      title: `${car.title} · ${price}`,
      description,
      ...(car.showroom ? { siteName: car.showroom.name } : {}),
      ...(photo ? { images: [{ url: new URL(photo.url, root).toString(), alt: car.title }] } : {}),
    },
    twitter: { card: photo ? "summary_large_image" : "summary" },
  };
}

export default async function ListingRoute(props: Props) {
  const [listing, listings, clock] = await Promise.all([load(props), loadListings(await requestLocale()), loadClock()]);
  const similar = listing.data && listings.data ? similarCars(listings.data.listings, listing.data) : [];
  return (
    <ListingPage listing={listing} similar={similar} now={clockNow(clock)} rootOrigin={serverEnv().origins.root} />
  );
}
