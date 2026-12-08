import { gte } from "drizzle-orm";
import { pointsLot } from "../db/schema/index.js";
import { addDays, addMonths, mytAt, mytDay } from "../time.js";

// the daily expiry run at 00:05 MYT, the latest one at or before now
export function expiryRunAt(now: Date) {
  const today = mytAt(mytDay(now), "00:05");
  return today <= now ? today : mytAt(addDays(mytDay(now), -1), "00:05");
}

// a Lot lasts through its expiry day, until the 00:05 run the morning after
export const liveFrom = (now: Date) => mytAt(mytDay(expiryRunAt(now)));
export const lotLive = (now: Date) => gte(pointsLot.expiresAt, liveFrom(now));

// 10:00 MYT, the given number of days before an expiry day
export const reminderAt = (expiresAt: Date, days: number) => mytAt(addDays(mytDay(expiresAt), -days), "10:00");

// the monthly Tier check runs on the 1st at 00:15 MYT; this is the latest one at or before now
export function tierCheckAt(now: Date) {
  const month = mytDay(now).slice(0, 7);
  const first = mytAt(`${month}-01`, "00:15");
  return first <= now ? first : addMonths(first, -1);
}
