import { MYT_OFFSET_MS } from "@/lib/demo-time";
import { intlLocale } from "@/lib/format";
import type { PublicBranch } from "@/lib/public-site";

// display only: worked out on each visit from the cached hours and the Demo Clock's time
const DAY_MS = 24 * 60 * 60 * 1000;
// a week and a holiday or two is as far ahead as anyone needs to read
const LOOK_AHEAD_DAYS = 14;

type Hours = PublicBranch["hours"][number];
export type Opening = { open: true } | { open: false; inDays: number; day: string; at: string } | null;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function hoursOn(branch: PublicBranch, day: string): { opensAt: string; closesAt: string } | null {
  if (branch.closedDates.some((d) => d.date === day)) return null;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const h = branch.hours.find((x) => x.weekday === weekday);
  return h?.opensAt && h.closesAt ? { opensAt: h.opensAt, closesAt: h.closesAt } : null;
}

function localNow(nowIso: string) {
  const local = new Date(Date.parse(nowIso) + MYT_OFFSET_MS);
  return { today: local.toISOString().slice(0, 10), now: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

// open if any of them is, else whichever opens first
export function soonestOpening(branches: PublicBranch[], nowIso: string): Opening {
  const openings = branches.map((b) => openingAt(b, nowIso));
  if (openings.some((o) => o?.open)) return { open: true };
  const shut = openings.flatMap((o) => (o && !o.open ? [o] : []));
  const when = (o: (typeof shut)[number]) => o.inDays * 24 * 60 + minutes(o.at);
  return shut.sort((a, b) => when(a) - when(b))[0] ?? null;
}

export function openingAt(branch: PublicBranch, nowIso: string): Opening {
  const { today, now } = localNow(nowIso);
  for (let inDays = 0; inDays <= LOOK_AHEAD_DAYS; inDays++) {
    const day = new Date(Date.parse(`${today}T00:00:00Z`) + inDays * DAY_MS).toISOString().slice(0, 10);
    const hours = hoursOn(branch, day);
    if (!hours) continue;
    if (inDays === 0 && now >= minutes(hours.opensAt) && now < minutes(hours.closesAt)) return { open: true };
    if (inDays > 0 || now < minutes(hours.opensAt)) return { open: false, inDays, day, at: hours.opensAt };
  }
  return null;
}

// "9:30 am", or "10 am" on the hour
export function formatClockTime(hhmm: string, locale: string) {
  const [h, m] = [Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))];
  return new Intl.DateTimeFormat(intlLocale(locale), {
    hour: "numeric",
    ...(m ? { minute: "2-digit" } : {}),
    hour12: true,
    timeZone: "UTC",
  }).format(Date.UTC(2000, 0, 1, h, m));
}

export const formatWeekday = (day: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`),
  );

// Monday first; 2026-12-14 is a Monday
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
const dayOf = (weekday: number) => `2026-12-${String(13 + (weekday === 0 ? 7 : weekday)).padStart(2, "0")}`;

export type HoursRun = { first: string; last: string; opensAt: string | null; closesAt: string | null };

// runs of days with the same hours, e.g. Mon–Sat 9:30–18:00 and Sun closed
export function weekRuns(hours: Hours[]): HoursRun[] {
  const runs: HoursRun[] = [];
  for (const weekday of WEEK) {
    const h = hours.find((x) => x.weekday === weekday);
    const opensAt = h?.opensAt ?? null;
    const closesAt = h?.closesAt ?? null;
    const last = runs.at(-1);
    if (last && last.opensAt === opensAt && last.closesAt === closesAt) last.last = dayOf(weekday);
    else runs.push({ first: dayOf(weekday), last: dayOf(weekday), opensAt, closesAt });
  }
  return runs;
}
