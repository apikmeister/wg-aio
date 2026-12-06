import { INTL_LOCALE } from "@/lib/locale";

// display only: the backend owns the Demo Clock
const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

const DATE_PARTS = { weekday: "short", day: "numeric", month: "short", year: "numeric" } as const;
const TIME_PARTS = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;

export function formatMyt(iso: string, locale: string, show: "dateTime" | "date" | "time" = "dateTime") {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    ...(show === "time" ? {} : DATE_PARTS),
    ...(show === "date" ? {} : TIME_PARTS),
  }).format(new Date(iso));
}

// Malaysia has no daylight saving, so a fixed +08:00 is exact
export const toMytInput = (iso: string) => new Date(Date.parse(iso) + MYT_OFFSET_MS).toISOString().slice(0, 16);
export const fromMytInput = (value: string) => `${value}:00+08:00`;
