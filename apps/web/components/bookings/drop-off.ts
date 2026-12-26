import { useLocale, useTranslations } from "next-intl";
import { mytDay } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { intlLocale } from "@/lib/format";

// the ready time, with its day when that isn't the day the visit starts
export const formatReady = (start: string, readyAt: string, locale: string) =>
  formatMyt(readyAt, locale, mytDay(readyAt) === mytDay(start) ? "time" : "dateTime");

export const formatReadyDay = (readyAt: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "Asia/Kuala_Lumpur" }).format(
    new Date(readyAt),
  );

// "Drop off … · Ready around …", with the ready day spelled out when the work runs past the first
export function useDropOff() {
  const t = useTranslations("times");
  const locale = useLocale();
  return (start: string, readyAt: string, startShows: "dateTime" | "time") =>
    t("dropOff", {
      start: formatMyt(start, locale, startShows),
      ready: formatReady(start, readyAt, locale),
    });
}
