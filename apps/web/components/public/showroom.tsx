"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { marker } from "@/components/marker";
import { ProblemState } from "@/components/problem-state";
import { CarCard } from "@/components/public/car-card";
import { HomeSection } from "@/components/public/home-section";
import { EmptyState } from "@/components/states";
import { CARS_HREF } from "@/lib/public-site";
import type { Loaded, PublicListing, PublicListings } from "@/lib/public-site";

const FIRST = 3;

// a taste of the cars for sale; the whole list, with its filters, is on /cars
export function Showroom({ listings, now }: { listings: Loaded<PublicListings>; now: string | null }) {
  const t = useTranslations("public.showroom");
  const router = useRouter();

  let body;
  if (listings.data === undefined) {
    body = <ProblemState error={listings.problem} onRetry={() => router.refresh()} />;
  } else {
    const forSale = listings.data.listings.filter((l) => l.status === "available");
    body =
      forSale.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <CarRow cars={forSale.slice(0, FIRST)} label={t("cars")} now={now} />
      );
  }

  return (
    <HomeSection
      id="showroom"
      name={t("title")}
      title={t.rich("heading", marker)}
      lead={
        <div className="text-sm text-pretty text-muted">
          <p>{t("who")}</p>
          <p>{t("buyers")}</p>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {body}
        <Link href={CARS_HREF} className={`${buttonVariants({ variant: "outline" })} min-h-11 self-start`}>
          {t("seeAll")}
        </Link>
      </div>
    </HomeSection>
  );
}

function CarRow({ cars, label, now }: { cars: PublicListing[]; label: string; now: string | null }) {
  return (
    <ul
      aria-label={label}
      className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 py-1 pb-3 md:-mx-6 md:scroll-px-6 md:px-6 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0"
    >
      {cars.map((car) => (
        <li key={car.id} className="w-[84%] shrink-0 snap-start sm:w-[46%] lg:w-auto">
          <CarCard car={car} now={now} />
        </li>
      ))}
    </ul>
  );
}
