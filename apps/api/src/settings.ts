import { inArray } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { setting } from "./db/schema/index.js";

// the spec's values, used until the Owner sets their own
export const SETTING_DEFAULTS = {
  "tier.silver.discount_pct": 0,
  "tier.gold.discount_pct": 5,
  "tier.platinum.discount_pct": 10,
  "tier.black.discount_pct": 15,
  "booking.lead_minutes": 120,
  "deposit.fixed_sen": 10000,
  "deposit.min_booking_sen": 30000,
  "deposit.quotation_pct": 30,
  "quotation.expiry_days": 14,
} as const;

type Key = keyof typeof SETTING_DEFAULTS;

export async function numberSettings<K extends Key>(db: Pick<Db, "select">, keys: K[]): Promise<Record<K, number>> {
  const rows = await db.select().from(setting).where(inArray(setting.key, keys));
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const value = rows.find((r) => r.key === key)?.value;
    out[key] = typeof value === "number" && Number.isFinite(value) ? value : SETTING_DEFAULTS[key];
  }
  return out;
}
