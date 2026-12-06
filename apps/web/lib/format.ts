import { INTL_LOCALE } from "@/lib/demo-time";

// display only: every amount arrives from the backend as integer sen
const intl = (locale: string) => INTL_LOCALE[locale] ?? "en-GB";

export function formatRm(sen: number, locale: string) {
  const amount = new Intl.NumberFormat(intl(locale), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Math.abs(sen) / 100,
  );
  return `${sen < 0 ? "−" : ""}RM ${amount}`;
}

export const formatCount = (n: number, locale: string) => new Intl.NumberFormat(intl(locale)).format(n);

export const formatShare = (part: number, whole: number, locale: string) =>
  new Intl.NumberFormat(intl(locale), { style: "percent" }).format(whole > 0 ? part / whole : 0);

// "2026-03" as a short month name
export const formatMonth = (month: string, locale: string) =>
  new Intl.DateTimeFormat(intl(locale), { month: "short", year: "2-digit", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

export const formatDay = (day: string, locale: string) =>
  new Intl.DateTimeFormat(intl(locale), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );
