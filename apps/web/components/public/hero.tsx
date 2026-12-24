import { useLocale, useTranslations } from "next-intl";
import { marker } from "@/components/marker";
import { ArrowDownIcon } from "@/components/public/icons";
import { formatClockTime, formatWeekday, soonestOpening } from "@/lib/opening";
import type { ClockNow, Loaded, PublicBranches } from "@/lib/public-site";

type Props = { branches: Loaded<PublicBranches>; clock: Loaded<ClockNow> };

// the place names, then whether any Branch is open by the same rule as the cards
function usePlacesLine({ branches, clock }: Props) {
  const t = useTranslations("public.hero");
  const locale = useLocale();
  const places = t("placeNames");
  const all = branches.data?.branches ?? [];
  if (all.length === 0 || !clock.data) return t("places");
  const next = soonestOpening(all, clock.data.now);
  if (!next) return t("places");
  if (next.open) return t("openNow", { places });
  const time = formatClockTime(next.at, locale);
  if (next.inDays === 0) return t("opensToday", { places, time });
  if (next.inDays === 1) return t("opensTomorrow", { places, time });
  return t("opensOn", { places, day: formatWeekday(next.day, locale), time });
}

export function Hero(props: Props) {
  const t = useTranslations("public.hero");
  const tApp = useTranslations("app");
  const places = usePlacesLine(props);
  return (
    <section aria-labelledby="hero-title" className="p-2 md:p-3">
      <div className="relative flex min-h-[86svh] flex-col justify-end overflow-hidden rounded-[22px] bg-[#0f0f11] pt-28 md:min-h-[34rem] md:rounded-[30px] md:pt-32">
        <div className="relative p-5 md:max-w-4xl md:px-12">
          <h1
            id="hero-title"
            className="wg-display text-[2.75rem] leading-[0.98] text-balance text-white md:text-[5rem]"
          >
            {tApp.rich("rootTagline", marker)}
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-pretty text-white/80">{t("lead")}</p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
            <a
              href="#prices"
              className="inline-flex h-12 items-center gap-2 rounded-full bg-accent px-6 font-semibold text-accent-foreground transition-colors hover:bg-[color-mix(in_oklab,var(--accent)_85%,white)]"
            >
              {t("seePrices")}
              <ArrowDownIcon />
            </a>
            <a
              href="#branches"
              className="inline-flex min-h-11 max-w-md items-center text-sm text-pretty text-white/80 underline decoration-white/30 underline-offset-4 hover:text-white hover:decoration-white"
            >
              {places}
            </a>
          </div>
        </div>
        {/* the badge's stripes sweep across like a car's livery, under the words, never behind them */}
        <div
          aria-hidden
          className="wg-livery mt-16 mb-14 -ml-[5%] h-20 w-[110%] origin-bottom-left -skew-y-6 md:mt-20 md:mb-12 md:h-28"
        />
      </div>
    </section>
  );
}
