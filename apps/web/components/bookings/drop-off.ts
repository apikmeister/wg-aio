import { useLocale, useTranslations } from "next-intl";
import { mytDay } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";

// "Drop off … · Ready around …", with the ready day spelled out when the work runs past the first
export function useDropOff() {
  const t = useTranslations("bookingDetail");
  const locale = useLocale();
  return (start: string, readyAt: string, startShows: "dateTime" | "time") =>
    t("dropOff", {
      start: formatMyt(start, locale, startShows),
      ready: formatMyt(readyAt, locale, mytDay(readyAt) === mytDay(start) ? "time" : "dateTime"),
    });
}
