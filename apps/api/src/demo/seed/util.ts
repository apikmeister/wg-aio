import { createHash } from "node:crypto";
import { DAY, MINUTE } from "../../time.js";

const digest = (s: string) => createHash("sha256").update(s).digest();

// the same key gives the same uuid on every reset, so persona Logins keep their sessions
export function seedId(key: string): string {
  const b = digest(`wg-demo:${key}`);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.subarray(0, 16).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// stands in for the hash of a random token that nobody holds
export const seedHash = (key: string) => digest(`wg-demo-token:${key}`);

export type Rng = ReturnType<typeof rng>;

// mulberry32, seeded per stream so one part of the seed can change without reshuffling the rest
export function rng(stream: string) {
  let a = digest(`wg-demo-rng:${stream}`).readUInt32LE(0);
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    weighted<T>(items: readonly (readonly [T, number])[]): T {
      const total = items.reduce((s, [, w]) => s + w, 0);
      let r = next() * total;
      for (const [item, w] of items) if ((r -= w) < 0) return item;
      return items[items.length - 1]![0];
    },
    shuffle<T>(items: T[]): T[] {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [items[i], items[j]] = [items[j]!, items[i]!];
      }
      return items;
    },
  };
}

// business dates are MYT calendar days, written yyyy-mm-dd
const MYT_MS = 8 * 60 * MINUTE;
export const at = (day: string, time = "00:00") => new Date(`${day}T${time}:00+08:00`);
export const dayOf = (d: Date) => new Date(d.getTime() + MYT_MS).toISOString().slice(0, 10);
export const minuteOfDay = (d: Date) => Math.round(((d.getTime() + MYT_MS) % DAY) / MINUTE);
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);

// same MYT wall time, n calendar months on; the 31st becomes the month's last day
export function addMonths(d: Date, n: number) {
  const local = new Date(d.getTime() + MYT_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  local.setUTCFullYear(y, m, Math.min(local.getUTCDate(), last));
  return new Date(local.getTime() - MYT_MS);
}

export const daysBetween = (from: string, to: string) => {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
};
