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

// the Lots of one status that change soonest, summed, e.g. "400 Points expire 20 Dec"
async function soonest(
  db: Db,
  customerId: string,
  status: "available" | "pending",
  at: typeof pointsLot.expiresAt | typeof pointsLot.availableAt,
) {
  const [row] = await db
    .select({ at, points: sum(pointsLot.remaining).mapWith(Number) })
    .from(pointsLot)
    .where(and(eq(pointsLot.customerId, customerId), eq(pointsLot.status, status), gt(pointsLot.remaining, 0)))
    .groupBy(at)
    .orderBy(asc(at))
    .limit(1);
  return row ? { points: row.points, at: row.at.toISOString() } : null;
}

// the cached numbers on the Customer row are written with every movement
export async function pointsSummary(db: Db, customerId: string, cached: Cached) {
  const expiry = await soonest(db, customerId, "available", pointsLot.expiresAt);
  const available = await soonest(db, customerId, "pending", pointsLot.availableAt);
  return {
    spendable: cached.pointsBalance,
    pending: cached.pointsPending,
    qualifying: cached.qualifyingPoints12m,
    soonestExpiry: expiry && { points: expiry.points, expiresAt: expiry.at },
    soonestAvailable: available && { points: available.points, availableAt: available.at },
    nextTier: await nextTier(db, cached.tier),
  };
}
