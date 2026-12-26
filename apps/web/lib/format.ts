import { INTL_LOCALE } from "@/lib/locale";

// display only: every amount arrives from the backend as integer sen
export const intlLocale = (locale: string) => INTL_LOCALE[locale] ?? "en-GB";

export function formatRm(sen: number, locale: string) {
  const amount = new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(sen) / 100);
  return `${sen < 0 ? "−" : ""}RM ${amount}`;
}

// a list price, without the sen when there are none: "RM 1,599"
export const formatPrice = (sen: number, locale: string) =>
  sen % 100 === 0 ? `RM ${new Intl.NumberFormat(intlLocale(locale)).format(sen / 100)}` : formatRm(sen, locale);

export const formatCount = (n: number, locale: string) => new Intl.NumberFormat(intlLocale(locale)).format(n);

// "+1,121" or "−2,000", with a real minus sign
export const formatSignedCount = (n: number, locale: string) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatCount(Math.abs(n), locale)}`;

// a Points balance, signed only when it's below zero
export const formatBalance = (n: number, locale: string) =>
  n < 0 ? formatSignedCount(n, locale) : formatCount(n, locale);

// zero shows as a dash so the figures that matter stand out
export const formatRmOrDash = (sen: number, locale: string) => (sen === 0 ? "—" : formatRm(sen, locale));

// a whole percent the backend worked out; null when there was nothing to measure
export const formatPercent = (percent: number | null, locale: string) =>
  percent === null
    ? "—"
    : new Intl.NumberFormat(intlLocale(locale), { style: "unit", unit: "percent" }).format(percent);

// "2026-03" as "Mar 2026": a two-digit year reads like a day of the month
export const formatMonth = (month: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

export const formatMonthOnly = (month: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { month: "short", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

// a chart axis amount: "RM 40K"
export const formatRmShort = (sen: number, locale: string) =>
  `RM ${new Intl.NumberFormat(intlLocale(locale), { notation: "compact", maximumFractionDigits: 1 }).format(sen / 100)}`;

// a calendar date from the backend, e.g. a Warranty's last day
export const formatDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

// "Sat, 12 Dec 2026"
export const formatFullDay = (day: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

export const formatDay = (day: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

// "1–11 Dec"
export const formatDayRange = (from: string, to: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "short", timeZone: "UTC" }).formatRange(
    new Date(`${from}T00:00:00Z`),
    new Date(`${to}T00:00:00Z`),
  );

// "Friday"
export const formatWeekday = (day: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );

export const SIX_DIGITS = /^\d{6}$/;

// typed ringgit like "797.50" to sen, or null when it isn't an amount
export const toSen = (rm: string) => (/^\d{1,7}(\.\d{1,2})?$/.test(rm.trim()) ? Math.round(Number(rm) * 100) : null);

// and back, for filling a field with what the server says
export const rmInput = (sen: number) => (sen / 100).toFixed(2);

// a form field as sent: anything that isn't a number goes as null, for the server to refuse by name
export const numberOf = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
export const senOf = (rm: string) => toSen(rm) ?? Number.NaN;

// how long something has waited: "40 minutes", "5 hours", "3 days"
export function formatAge(fromIso: string, nowIso: string, locale: string) {
  const minutes = Math.max(0, Math.floor((Date.parse(nowIso) - Date.parse(fromIso)) / 60_000));
  const [value, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 24 * 60
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / 1440), "day"];
  return new Intl.NumberFormat(intlLocale(locale), { style: "unit", unit, unitDisplay: "long" }).format(value);
}
