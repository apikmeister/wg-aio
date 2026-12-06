import { and, asc, eq, gt, sum } from "drizzle-orm";
import { TIERS } from "@wg/contract";
import type { Db } from "../db/client.js";
import { pointsLot, setting } from "../db/schema/index.js";

type Tier = (typeof TIERS)[number];
type Cached = { tier: Tier; pointsBalance: number; pointsPending: number; qualifyingPoints12m: number };

async function nextTier(db: Db, tier: Tier) {
  const next = TIERS[TIERS.indexOf(tier) + 1];
  if (!next) return null;
  const [row] = await db
    .select({ value: setting.value })
    .from(setting)
    .where(eq(setting.key, `tier.${next}.threshold`));
  return typeof row?.value === "number" ? { tier: next, qualifying: row.value } : null;
}

// the cached numbers on the Customer row are written with every movement
export async function pointsSummary(db: Db, customerId: string, cached: Cached) {
  const [soonest] = await db
    .select({ expiresAt: pointsLot.expiresAt, points: sum(pointsLot.remaining).mapWith(Number) })
    .from(pointsLot)
    .where(and(eq(pointsLot.customerId, customerId), eq(pointsLot.status, "available"), gt(pointsLot.remaining, 0)))
    .groupBy(pointsLot.expiresAt)
    .orderBy(asc(pointsLot.expiresAt))
    .limit(1);
  return {
    spendable: cached.pointsBalance,
    pending: cached.pointsPending,
    qualifying: cached.qualifyingPoints12m,
    soonestExpiry: soonest ? { points: soonest.points, expiresAt: soonest.expiresAt.toISOString() } : null,
    nextTier: await nextTier(db, cached.tier),
  };
}
