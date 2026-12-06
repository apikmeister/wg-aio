// display only: the backend owns the Demo Clock
const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
export const INTL_LOCALE: Record<string, string> = { en: "en-GB", ms: "ms-MY", "zh-CN": "zh-CN" };

export function formatMyt(iso: string, locale: string) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", {
    timeZone: "Asia/Kuala_Lumpur",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

// Malaysia has no daylight saving, so a fixed +08:00 is exact
export const toMytInput = (iso: string) => new Date(Date.parse(iso) + MYT_OFFSET_MS).toISOString().slice(0, 16);
export const fromMytInput = (value: string) => `${value}:00+08:00`;
