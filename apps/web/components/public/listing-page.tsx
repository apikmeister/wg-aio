"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ListingDetails, StatusDot } from "@/components/public/listing";
import { ProblemState } from "@/components/problem-state";
import type { Loaded, PublicListing } from "@/lib/public-site";

// the Listing drawer's content on a page of its own, for direct links
export function ListingPage({ listing }: { listing: Loaded<PublicListing> }) {
  const t = useTranslations("public.hero");
  const router = useRouter();
  const car = listing.data;
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-10 md:px-6">
      <Link href="/#showroom" className="self-start text-sm text-muted underline-offset-4 hover:underline">
        {t("carsForSale")}
      </Link>
      {car ? (
        <>
          <div className="flex flex-col items-start gap-2">
            <StatusDot status={car.status} />
            <h1 className="wg-display text-3xl font-semibold text-balance">{car.title}</h1>
          </div>
          <ListingDetails car={car} />
        </>
      ) : (
        <ProblemState error={listing.problem} onRetry={() => router.refresh()} />
      )}
    </main>
  );
}
