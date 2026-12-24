import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { coverLink } from "@/components/club/parts";
import { CarIcon, DropIcon, GaugeIcon, GearboxIcon } from "@/components/public/icons";
import { CarPhoto } from "@/components/public/listing";
import { PhotoSlot } from "@/components/public/photo-slot";
import { formatCount, formatPrice } from "@/lib/format";
import { listingHref } from "@/lib/public-site";
import type { PublicListing } from "@/lib/public-site";

const BADGE: Record<PublicListing["status"], string> = {
  available: "bg-accent text-accent-foreground",
  reserved: "bg-white text-black",
  sold: "bg-black/70 text-white ring-1 ring-white/40",
};

// one car in the Showroom row; the whole card leads to the car's own page
export function CarCard({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  const specs = [
    { Icon: GaugeIcon, text: t("km", { km: formatCount(car.mileageKm, locale) }) },
    { Icon: CarIcon, text: car.body },
    { Icon: GearboxIcon, text: car.transmission },
    { Icon: DropIcon, text: car.colour },
  ];
  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-[20px] bg-surface ring-1 ring-white/5 transition-colors hover:bg-surface-secondary has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-focus">
      <CarPhoto car={car} alt="" fallback={<PhotoSlot what={t("photoToCome")} className="aspect-[4/3] w-full" />} />
      <span
        className={`absolute top-3 left-3 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide uppercase ${BADGE[car.status]}`}
      >
        {t(`statuses.${car.status}`)}
      </span>
      <div className="flex flex-1 flex-col gap-4 p-4 md:p-5">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <h3 className="min-w-0 text-lg leading-snug">
            <Link href={listingHref(car.id)} className={coverLink}>
              {car.title}
            </Link>
          </h3>
          <span
            className={`shrink-0 pt-0.5 text-sm font-semibold tabular-nums ${car.status === "sold" ? "text-muted" : ""}`}
          >
            {formatPrice(car.priceSen, locale)}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {specs.map(
            ({ Icon, text }, i) =>
              text && (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2 py-1 text-xs text-muted"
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
