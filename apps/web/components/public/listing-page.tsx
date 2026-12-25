"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { ProblemState } from "@/components/problem-state";
import { BadgePill } from "@/components/public/car-card";
import { ListingDetails, StatusDot } from "@/components/public/listing";
import { SaveCar, SavedLink } from "@/components/public/save-car";
import { carBadge, CARS_HREF } from "@/lib/public-site";
import type { Loaded, PublicListing } from "@/lib/public-site";

type Props = { listing: Loaded<PublicListing>; similar: PublicListing[]; now: string | null; rootOrigin: string };

export function ListingPage({ listing, similar, now, rootOrigin }: Props) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const router = useRouter();
  const car = listing.data;
  const badge = car ? carBadge(car, now) : null;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackLink href={CARS_HREF}>{t("allCars")}</BackLink>
        <SavedLink />
      </div>
      {car ? (
        <>
          <div className="flex flex-col items-start gap-2">
            <div className="flex w-full items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusDot status={car.status} />
                {badge && <BadgePill badge={badge} />}
              </div>
              <SaveCar car={car} labelled />
            </div>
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
          <ListingDetails car={car} similar={similar} now={now} rootOrigin={rootOrigin} />
        </>
      ) : (
        <ProblemState error={listing.problem} onRetry={() => router.refresh()} />
      )}
    </div>
  );
}
