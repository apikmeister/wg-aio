import { useLocale, useTranslations } from "next-intl";
import { marker } from "@/components/marker";
import { ArrowDownIcon } from "@/components/public/icons";
import { PhotoSlot } from "@/components/public/photo-slot";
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
      <div className="relative flex min-h-[86svh] overflow-hidden rounded-[22px] md:min-h-[44rem] md:rounded-[30px]">
        <PhotoSlot what={t("photo")} labelAt="end" className="absolute! inset-0" />
        <div
          aria-hidden
          className="absolute inset-0 bg-[linear-gradient(to_top,rgba(0,0,0,0.7),rgba(0,0,0,0.05)_60%,rgba(0,0,0,0.25))]"
        />
        <div className="relative mt-auto p-5 pb-16 md:max-w-3xl md:p-12">
          <h1
            id="hero-title"
            className="wg-display text-[2.6rem] leading-[1.02] font-semibold text-balance text-white md:text-[4.25rem]"
          >
            {tApp.rich("rootTagline", marker)}
          </h1>
          <p className="mt-5 max-w-md text-sm leading-relaxed text-pretty text-white/80">{t("lead")}</p>
          <a
            href="#branches"
            className="mt-1 inline-flex min-h-11 max-w-md items-center text-sm text-pretty text-white/80 underline decoration-white/30 underline-offset-4 hover:text-white hover:decoration-white"
          >
            {places}
          </a>
          <a
            href="#prices"
            aria-label={t("seePrices")}
            className="mt-6 grid size-11 place-items-center rounded-full border border-white/60 text-white transition-colors hover:border-accent hover:text-accent"
          >
            <ArrowDownIcon />
          </a>
        </div>
      </div>
    </section>
  );
}
