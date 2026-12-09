import { inArray } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { setting } from "./db/schema/index.js";

// the spec's values, used until the Owner sets their own
export const SETTING_DEFAULTS = {
  "tier.silver.discount_pct": 0,
  "tier.gold.discount_pct": 5,
  "tier.platinum.discount_pct": 10,
  "tier.black.discount_pct": 15,
  "tier.silver.threshold": 0,
  "tier.gold.threshold": 3000,
  "tier.platinum.threshold": 10000,
  "tier.black.threshold": 30000,
  "tier.silver.multiplier": 1,
  "tier.gold.multiplier": 1.25,
  "tier.platinum.multiplier": 1.5,
  "tier.black.multiplier": 2,
  "lock.job_days": 7,
  "lock.car_days": 14,
  "earn.detailing_points_per_rm": 1,
  "earn.car_rm_per_point": 100,
  "car_discount.cap_sen": 200000,
  "voucher.months": 6,
  "voucher_return.days": 90,
  "expiry.months": 24,
  "care_reminder.months": 3,
  "referral.points": 300,
  "booking.lead_minutes": 120,
  "deposit.fixed_sen": 10000,
  "deposit.min_booking_sen": 30000,
  "deposit.quotation_pct": 30,
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;

export async function numberSettings<K extends SettingKey>(
  db: Pick<Db, "select">,
  keys: K[],
): Promise<Record<K, number>> {
  const rows = await db.select().from(setting).where(inArray(setting.key, keys));
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const value = rows.find((r) => r.key === key)?.value;
    out[key] = typeof value === "number" && Number.isFinite(value) ? value : SETTING_DEFAULTS[key];
  }
  return out;
}
