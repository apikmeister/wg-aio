import { useLocale, useTranslations } from "next-intl";
import { homeColumn } from "@/components/public/home-section";
import { CarIcon, ListIcon, PinIcon } from "@/components/public/icons";
import { formatCount } from "@/lib/format";
import type { Loaded, PublicBranches, PublicCatalogue, PublicListings } from "@/lib/public-site";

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
  const figures = [
    { key: "branches", Icon: PinIcon, count: branches.data?.branches.length },
    {
      key: "services",
      Icon: ListIcon,
      count: catalogue.data?.services.filter((s) => s.pricing === "size_class").length,
    },
    { key: "cars", Icon: CarIcon, count: listings.data?.listings.filter((l) => l.status === "available").length },
  ] as const;
  const known = figures.flatMap(({ count, ...figure }) => (count ? [{ ...figure, count }] : []));
  if (known.length === 0) return null;

  return (
    <section aria-label={t("label")} className={homeColumn}>
      <dl className="grid grid-cols-3 border-b border-separator py-10 md:py-14">
        {known.map(({ key, Icon, count }) => (
          <div
            key={key}
            className="flex flex-col-reverse justify-end gap-1.5 border-separator pr-2 not-first:border-l not-first:pl-3 md:pr-4 md:not-first:pl-8"
          >
            <dt className="max-w-44 text-xs leading-snug text-pretty text-muted md:pl-8">{t(key, { count })}</dt>
            <dd className="flex items-center gap-2 text-3xl leading-none font-light tabular-nums md:text-4xl">
              <span className="text-muted md:me-1">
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
