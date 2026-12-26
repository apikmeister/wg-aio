import { Fragment } from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { coverLink } from "@/components/club/parts";
import { CarPhoto, StatusDot } from "@/components/public/listing";
import { PhotoSlot } from "@/components/public/photo-slot";
import { SaveCar } from "@/components/public/save-car";
import { monthlySen } from "@/lib/car-finance";
import { formatCount, formatPrice } from "@/lib/format";
import { carBadge, listingHref, wasPriceSen } from "@/lib/public-site";
import type { CarBadge, PublicListing } from "@/lib/public-site";

export function BadgePill({ badge }: { badge: CarBadge }) {
  const t = useTranslations("public.showroom.badges");
  const tone = badge === "priceDrop" ? "bg-success-soft text-success-soft-foreground" : "bg-foreground text-background";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{t(badge)}</span>;
}

// "HR-V" stays in one piece at the end of a line
export function CarTitle({ title }: { title: string }) {
  return title.split(" ").map((word, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      {word.includes("-") ? <span className="whitespace-nowrap">{word}</span> : word}
    </Fragment>
  ));
}

type Props = { car: PublicListing; now: string | null; heading?: "h2" | "h3" };

export function CarCard({ car, now, heading: Heading = "h3" }: Props) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const locale = useLocale();
  const badge = carBadge(car, now);
  const was = wasPriceSen(car, now);
  const specs = [
    tCar("km", { km: formatCount(car.mileageKm, locale) }),
    tCar(`bodies.${car.body}`),
    tCar(`gearboxes.${car.transmission}`),
    car.specs.fuel ? tCar(`fuels.${car.specs.fuel}`) : car.colour,
  ];
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-[20px] bg-surface ring-1 ring-border transition-colors hover:bg-surface-secondary has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus">
      <CarPhoto car={car} alt="" fallback={<PhotoSlot what={t("photoToCome")} className="aspect-[4/3] w-full" />} />
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 pr-14">
        <span className="rounded-full bg-surface px-2.5 py-1 font-medium shadow-[0_1px_4px_rgb(0_0_0/0.16)]">
          <StatusDot status={car.status} />
        </span>
        {badge && <BadgePill badge={badge} />}
      </div>
      <SaveCar car={car} />
      <div className="flex flex-1 flex-col gap-4 p-4 md:p-5">
        <div className="flex items-start justify-between gap-4 border-b border-separator pb-4">
          <Heading className="min-w-0 text-lg leading-snug">
            <Link href={listingHref(car.id)} className={coverLink}>
              <CarTitle title={car.title} />
            </Link>
          </Heading>
          <span className="flex shrink-0 flex-col items-end gap-0.5 pt-0.5 text-right">
            {was !== null && (
              <s className="text-xs text-muted tabular-nums">
                <span className="sr-only">{t("wasPrice")} </span>
                {formatPrice(was, locale)}
              </s>
            )}
            <span className={`text-sm font-semibold tabular-nums ${car.status === "sold" ? "text-muted" : ""}`}>
              {formatPrice(car.priceSen, locale)}
            </span>
            {car.status !== "sold" && (
              <span className="text-xs text-muted tabular-nums">
                {t("monthlyShort", { amount: formatPrice(monthlySen(car.priceSen, car.finance), locale) })}
              </span>
            )}
          </span>
        </div>
        <p className="text-sm text-pretty text-muted">{specs.filter(Boolean).join(" · ")}</p>
      </div>
    </article>
  );
}
