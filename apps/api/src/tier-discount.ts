import type { TIERS } from "@wg/contract";
import type { Db } from "./db/client.js";
import { numberSettings } from "./settings.js";

type Tier = (typeof TIERS)[number];

export async function discountPctFor(db: Pick<Db, "select">, tier: Tier) {
  const key = `tier.${tier}.discount_pct` as const;
  return (await numberSettings(db, [key]))[key];
}

// whole-ringgit prices and 5% steps keep this exact, so the rounding never shows
export const tierDiscountSen = (priceSen: number, pct: number) => Math.round((priceSen * pct) / 100);
