"use client";

import { Button } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { marker } from "@/components/marker";
import { PointsLane } from "@/components/points-lane";
import { HomeSection } from "@/components/public/home-section";
import { formatCount, formatPrice, formatRm } from "@/lib/format";
import type { SizeClass } from "@/lib/handoff";
import { LADDER, listTotal, polishOf, NO_CHOICE, priceOf, serviceName } from "@/lib/public-site";
import type { CatalogueService, PublicListing, PublicPoints } from "@/lib/public-site";

const CERAMIC = LADDER.find((s) => s.id === "ceramic")!.codes(polishOf(NO_CHOICE, "ceramic"));

// what these Points take off, in the steps they're spent in; nothing below the least that can be spent
const worthSen = (points: number, { step, min, senPerPoint }: PublicPoints["pointsRule"]) =>
  points < min ? 0 : (points - (points % step)) * senPerPoint;

// both ways round, with a car that's for sale now and a price from the list
export function SharedPoints({
  rules,
  cars,
  services,
  size,
  onClub,
}: {
  rules: PublicPoints | undefined;
  cars: PublicListing[];
  services: CatalogueService[];
  size: SizeClass;
  onClub: () => void;
}) {
  const t = useTranslations("public.sharedPoints");
  const tSize = useTranslations("public.prices.sizes");
  const locale = useLocale();
  if (!rules) return null;

  const car = cars.find((l) => l.status === "available");
  const carPoints = car ? Math.floor(car.priceSen / (rules.carRmPerPoint * 100)) : 0;
  const offDetailing = worthSen(carPoints, rules.pointsRule);

  const hasCeramic = CERAMIC.every((code) => priceOf(services, code, size) !== undefined);
  const careSen = hasCeramic ? listTotal(services, CERAMIC, size) : 0;
  const carePoints = Math.floor((careSen * rules.detailingPointsPerRm) / 100);
  const offCar = Math.min(worthSen(carePoints, rules.pointsRule), rules.carDiscountCapSen);
  if (!offDetailing && !offCar) return null;

  const detailing = { mark: "detailing", name: "WG Detailing" } as const;
  const automotives = { mark: "wheelersgate", name: "Wheelersgate Automotives" } as const;

  return (
    <HomeSection
      id="points"
      name={t("name")}
      title={t.rich("heading", marker)}
      lead={<p className="max-w-xl text-pretty text-muted">{t("lead")}</p>}
    >
      <div className="rounded-[22px] bg-surface px-5 ring-1 ring-border md:px-8">
        <ul className="flex flex-col divide-y divide-separator">
          {offCar > 0 && (
            <PointsLane
              from={{
                mark: detailing.mark,
                title: CERAMIC.map((code) => serviceName(services, code, locale)).join(" + "),
                body: t("care", { size: tSize(`${size}.name`), price: formatPrice(careSen, locale) }),
              }}
              points={t("points", { count: carePoints })}
              to={{
                mark: automotives.mark,
                title: t("offCar", { amount: formatPrice(offCar, locale) }),
                body: t("at", { company: automotives.name }),
              }}
            />
          )}
          {car && offDetailing > 0 && (
            <PointsLane
              from={{
                mark: automotives.mark,
                title: car.title,
                body: t("bought", { price: formatPrice(car.priceSen, locale) }),
              }}
              points={t("points", { count: carPoints })}
              to={{
                mark: detailing.mark,
                title: t("offDetailing", { amount: formatPrice(offDetailing, locale) }),
                body: t("at", { company: detailing.name }),
              }}
            />
          )}
        </ul>
      </div>
      <div className="mt-6 flex flex-col items-start gap-4 md:flex-row md:items-center md:justify-between">
        <p className="max-w-xl text-sm text-pretty text-muted">
          {t("rules", {
            perRm: rules.detailingPointsPerRm,
            rmPerPoint: formatCount(rules.carRmPerPoint, locale),
            step: rules.pointsRule.step,
            stepWorth: formatRm(rules.pointsRule.step * rules.pointsRule.senPerPoint, locale),
            cap: formatPrice(rules.carDiscountCapSen, locale),
          })}
        </p>
        <Button variant="outline" className="min-h-11 shrink-0" onPress={onClub}>
          {t("club")}
        </Button>
      </div>
    </HomeSection>
  );
}
