import { SIZE_CLASSES } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { marker } from "@/components/marker";
import { localName } from "@/lib/club";
import { formatPrice, intlLocale } from "@/lib/format";
import type { SizeClass } from "@/lib/handoff";
import { SIZE_GUIDE } from "@/lib/size-guide";
import { formatClockTime, formatWeekday, soonestOpening } from "@/lib/opening";
import { LADDER, serviceName, stepFrom } from "@/lib/public-site";
import type { CatalogueService, ClockNow, Loaded, PublicBranches } from "@/lib/public-site";

type Props = { branches: Loaded<PublicBranches>; clock: Loaded<ClockNow> };

// the place names, then whether any Branch is open by the same rule as the cards
function usePlacesLine({ branches, clock }: Props) {
  const t = useTranslations("public.hero");
  const locale = useLocale();
  const all = branches.data?.branches ?? [];
  if (all.length === 0) return t("places");
  const places = new Intl.ListFormat(intlLocale(locale)).format(all.map((b) => localName(b.name, locale)));
  const next = clock.data && soonestOpening(all, clock.data.now);
  if (!next) return places;
  if (next.open) return t("openNow", { places });
  const time = formatClockTime(next.at, locale);
  if (next.inDays === 0) return t("opensToday", { places, time });
  if (next.inDays === 1) return t("opensTomorrow", { places, time });
  return t("opensOn", { places, day: formatWeekday(next.day, locale), time });
}

export function Hero({
  services,
  onSize,
  onFindCar,
  ...props
}: Props & { services: CatalogueService[]; onSize: (size: SizeClass) => void; onFindCar: () => void }) {
  const t = useTranslations("public");
  const tApp = useTranslations("app");
  const locale = useLocale();
  const places = usePlacesLine(props);
  const washFrom = stepFrom(services, LADDER[0]!);
  const wash = serviceName(services, "premium_car_wash", locale);
  const examples = (size: SizeClass) => SIZE_GUIDE[size].slice(0, 2).join(", ");
  return (
    <section aria-labelledby="hero-title" className="p-2 md:p-3">
      <div className="relative flex flex-col justify-end overflow-hidden rounded-[22px] bg-[#0f0f11] [--focus:#e8b65a] pt-10 md:min-h-[36rem] md:rounded-[30px] md:pt-24">
        <div className="relative p-5 md:max-w-4xl md:px-12">
          <h1
            id="hero-title"
            className="wg-display text-[2.5rem] leading-[0.98] text-balance text-white md:text-[5rem]"
          >
            {tApp.rich("rootTagline", marker)}
          </h1>
          <p className="mt-4 max-w-md text-base leading-relaxed text-pretty text-white/80">{t("hero.lead")}</p>
          {/* the first thing to do is the real one: say the car's size and see its prices */}
          <nav aria-labelledby="hero-sizes" className="mt-7 max-w-md">
            <h2 id="hero-sizes" className="text-sm font-semibold text-white">
              {t("hero.pickSize")}
            </h2>
            {/* the plates themselves are the buttons, like the one on the car */}
            <ul className="mt-3 grid grid-cols-4 gap-2">
              {SIZE_CLASSES.map((size) => (
                <li key={size}>
                  <a href="#prices" onClick={() => onSize(size)} className="group flex flex-col items-stretch gap-1.5">
                    <span
                      aria-hidden
                      className="wg-display grid h-12 place-items-center rounded-[6px] bg-[#0b0b0c] text-xl leading-none font-extrabold text-[#f2f2f2] ring-[1.5px] ring-white/55 transition-shadow ring-inset group-hover:ring-white md:h-14 md:text-2xl"
                    >
                      {size}
                    </span>
                    <span aria-hidden className="text-center text-xs leading-tight text-balance text-white/70">
                      {examples(size)}
                    </span>
                    <span className="sr-only">
                      {t(`prices.sizes.${size}.name`)}, {examples(size)}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            <a
              href="#find-car"
              onClick={onFindCar}
              className="mt-1 inline-flex min-h-11 items-center text-sm text-white/80 underline decoration-white/30 underline-offset-4 hover:text-white hover:decoration-white"
            >
              {t("prices.findCar")}
            </a>
            {washFrom !== null && wash && (
              <p className="mt-1 text-sm text-white/75">
                {t("hero.washFrom", { service: wash, price: formatPrice(washFrom, locale) })}
              </p>
            )}
          </nav>
          <a
            href="#branches"
            className="mt-4 inline-flex min-h-11 max-w-md items-center text-sm text-pretty text-white/80 underline decoration-white/30 underline-offset-4 hover:text-white hover:decoration-white"
          >
            {places}
          </a>
        </div>
        {/* the badge's stripes sweep across like a car's livery, under the words, never behind them */}
        <div
          aria-hidden
          className="wg-livery mt-6 mb-8 -ml-[5%] h-12 w-[110%] origin-bottom-left -skew-y-6 md:mt-12 md:mb-12 md:h-24"
        />
      </div>
    </section>
  );
}
