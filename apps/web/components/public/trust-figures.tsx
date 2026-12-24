import { useLocale, useTranslations } from "next-intl";
import { homeColumn } from "@/components/public/home-section";
import { CarIcon, ClockIcon, ListIcon, PinIcon } from "@/components/public/icons";
import { formatCount } from "@/lib/format";
import type { Loaded, PublicBranches, PublicCatalogue, PublicListings } from "@/lib/public-site";

// each figure is counted from what the page loaded, and left out when there's nothing to count
export function TrustFigures({
  catalogue,
  branches,
  listings,
}: {
  catalogue: Loaded<PublicCatalogue>;
  branches: Loaded<PublicBranches>;
  listings: Loaded<PublicListings>;
}) {
  const t = useTranslations("public.figures");
  const locale = useLocale();
  const openWeekdays = branches.data?.branches.flatMap((b) => b.hours.filter((h) => h.opensAt).map((h) => h.weekday));
  const figures = [
    { key: "branches", Icon: PinIcon, count: branches.data?.branches.length },
    {
      key: "services",
      Icon: ListIcon,
      count: catalogue.data?.services.filter((s) => s.pricing === "size_class").length,
    },
    { key: "cars", Icon: CarIcon, count: listings.data?.listings.filter((l) => l.status === "available").length },
    { key: "days", Icon: ClockIcon, count: new Set(openWeekdays).size },
  ] as const;
  const known = figures.flatMap(({ count, ...figure }) => (count ? [{ ...figure, count }] : []));
  if (known.length === 0) return null;

  return (
    <section aria-label={t("label")} className={homeColumn}>
      <dl className="grid grid-cols-2 gap-y-8 border-b border-white/10 py-10 md:py-14 lg:flex">
        {known.map(({ key, Icon, count }) => (
          <div
            key={key}
            className="flex flex-col-reverse justify-end gap-1.5 border-white/15 pr-4 even:border-l even:pl-4 md:even:pl-8 lg:flex-1 lg:not-first:border-l lg:not-first:pl-8"
          >
            <dt className="max-w-44 pl-8 text-xs leading-snug text-pretty text-muted">{t(key, { count })}</dt>
            <dd className="flex items-center gap-3 text-3xl leading-none font-light tabular-nums md:text-4xl">
              <span className="text-muted">
                <Icon size={20} />
              </span>
              {formatCount(count, locale)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
