export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// the business runs on MYT, UTC+8 all year
export const BUSINESS_TZ = "Asia/Kuala_Lumpur";
export const MYT_OFFSET = 8 * HOUR;

// a MYT calendar day is written yyyy-mm-dd
export const mytAt = (day: string, time = "00:00") => new Date(`${day}T${time}:00+08:00`);
export const mytDay = (d: Date) => new Date(d.getTime() + MYT_OFFSET).toISOString().slice(0, 10);
export const mytIso = (d: Date) => `${new Date(d.getTime() + MYT_OFFSET).toISOString().slice(0, 19)}+08:00`;
// Postgres gives times as HH:MM:SS
export const hhmm = (time: string) => time.slice(0, 5);

// same MYT wall time, n calendar months on; the 31st becomes the month's last day
export function addMonths(d: Date, n: number) {
  const local = new Date(d.getTime() + MYT_OFFSET);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  local.setUTCFullYear(y, m, Math.min(local.getUTCDate(), last));
  return new Date(local.getTime() - MYT_OFFSET);
}

// raw SQL hands timestamps back as strings
export const iso = (value: string | Date) => new Date(value).toISOString();

// n calendar days on from a yyyy-mm-dd day; n can be negative
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// the `count` yyyy-mm months that end with the one holding `day`
export function monthsUpTo(day: string, count: number) {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - count + i, 1)).toISOString().slice(0, 7));
}
