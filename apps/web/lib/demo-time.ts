import { intlLocale } from "@/lib/format";

// display only: the backend owns the Demo Clock
export const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

const DATE_PARTS = { weekday: "short", day: "numeric", month: "short", year: "numeric" } as const;
const TIME_PARTS = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;

// dayTime: a weekday and the time, for something on a nearby day
type Show = "dateTime" | "date" | "time" | "dayTime";

export function formatMyt(iso: string, locale: string, show: Show = "dateTime") {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "Asia/Kuala_Lumpur",
    ...(show === "time" ? {} : show === "dayTime" ? { weekday: "short" } : DATE_PARTS),
    ...(show === "date" ? {} : TIME_PARTS),
  }).format(new Date(iso));
}

export const formatMytMonth = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "Asia/Kuala_Lumpur",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));

// "10:00–20:30"
export const formatMytRange = (start: string, end: string, locale: string) =>
  `${formatMyt(start, locale, "time")}–${formatMyt(end, locale, "time")}`;

// Malaysia has no daylight saving, so a fixed +08:00 is exact
export const toMytInput = (iso: string) => new Date(Date.parse(iso) + MYT_OFFSET_MS).toISOString().slice(0, 16);
export const fromMytInput = (value: string) => `${value}:00+08:00`;
