import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { coverLink } from "@/components/club/parts";
import { CarIcon, DropIcon, GaugeIcon, GearboxIcon } from "@/components/public/icons";
import { CarPhoto, StatusDot } from "@/components/public/listing";
import { PhotoSlot } from "@/components/public/photo-slot";
import { monthlySen } from "@/lib/car-finance";
import { formatCount, formatPrice } from "@/lib/format";
import { listingHref } from "@/lib/public-site";
import type { PublicListing } from "@/lib/public-site";

export function CarCard({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const locale = useLocale();
  const specs = [
    { Icon: GaugeIcon, text: tCar("km", { km: formatCount(car.mileageKm, locale) }) },
    { Icon: CarIcon, text: tCar(`bodies.${car.body}`) },
    { Icon: GearboxIcon, text: tCar(`gearboxes.${car.transmission}`) },
    { Icon: DropIcon, text: car.specs.fuel ? tCar(`fuels.${car.specs.fuel}`) : car.colour },
  ];
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-[20px] bg-surface ring-1 ring-border transition-colors hover:bg-surface-secondary has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus">
      <CarPhoto car={car} alt="" fallback={<PhotoSlot what={t("photoToCome")} className="aspect-[4/3] w-full" />} />
      <span className="absolute top-3 left-3 rounded-full bg-surface px-2.5 py-1 font-medium shadow-[0_1px_4px_rgb(0_0_0/0.16)]">
        <StatusDot status={car.status} />
      </span>
      <div className="flex flex-1 flex-col gap-4 p-4 md:p-5">
        <div className="flex items-start justify-between gap-4 border-b border-separator pb-4">
          <h3 className="min-w-0 text-lg leading-snug">
            <Link href={listingHref(car.id)} className={coverLink}>
              {car.title}
            </Link>
          </h3>
          <span className="flex shrink-0 flex-col items-end gap-0.5 pt-0.5 text-right">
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
        <div className="flex flex-wrap gap-1.5">
          {specs.map(
            ({ Icon, text }, i) =>
              text && (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-xs text-muted"
                >
                  <Icon size={13} />
                  {text}
                </span>
              ),
          )}
        </div>
      </div>
    </article>
  );
}
