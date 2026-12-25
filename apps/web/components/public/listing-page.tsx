"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { ProblemState } from "@/components/problem-state";
import { ListingDetails, StatusDot } from "@/components/public/listing";
import { CARS_HREF } from "@/lib/public-site";
import type { Loaded, PublicListing } from "@/lib/public-site";

export function ListingPage({ listing, rootOrigin }: { listing: Loaded<PublicListing>; rootOrigin: string }) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const router = useRouter();
  const car = listing.data;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <BackLink href={CARS_HREF}>{t("allCars")}</BackLink>
      {car ? (
        <>
          <div className="flex flex-col items-start gap-2">
            <StatusDot status={car.status} />
            <h1 className="wg-display text-3xl font-semibold text-balance">{car.title}</h1>
            <p className="text-sm text-muted">
              {[
                tCar(`conditions.${car.specs.condition}`),
                car.specs.registeredYear && tCar("registeredIn", { year: String(car.specs.registeredYear) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <ListingDetails car={car} rootOrigin={rootOrigin} />
        </>
      ) : (
        <ProblemState error={listing.problem} onRetry={() => router.refresh()} />
      )}
    </div>
  );
}
