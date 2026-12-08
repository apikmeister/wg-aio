import type { Tier } from "@wg/contract";
import { tierRules } from "./club/tiers.js";
import type { Db } from "./db/client.js";

export async function discountPctFor(db: Pick<Db, "select">, tier: Tier) {
  return (await tierRules(db)).find((r) => r.tier === tier)!.discountPct;
}

// whole-ringgit prices and 5% steps keep this exact, so the rounding never shows
export const tierDiscountSen = (priceSen: number, pct: number) => Math.round((priceSen * pct) / 100);
