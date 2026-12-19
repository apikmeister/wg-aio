"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { ProblemState } from "@/components/problem-state";
import { ListingDetails, StatusDot } from "@/components/public/listing";
import type { Loaded, PublicListing } from "@/lib/public-site";

// the Listing drawer's content on a page of its own, for direct links
export function ListingPage({ listing, siteOrigin }: { listing: Loaded<PublicListing>; siteOrigin: string }) {
  const t = useTranslations("public.showroom");
  const router = useRouter();
  const car = listing.data;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <BackLink href="/#showroom">{t("allCars")}</BackLink>
      {car ? (
        <>
          <div className="flex flex-col items-start gap-2">
            <StatusDot status={car.status} />
            <h1 className="wg-display text-3xl font-semibold text-balance">{car.title}</h1>
          </div>
          <ListingDetails car={car} siteOrigin={siteOrigin} />
        </>
      ) : (
        <ProblemState error={listing.problem} onRetry={() => router.refresh()} />
      )}
    </div>
  );
}
