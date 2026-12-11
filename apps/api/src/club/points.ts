import { and, asc, eq, gt, sum } from "drizzle-orm";
import type { Tier } from "@wg/contract";
import type { Db } from "../db/client.js";
import { pointsLot } from "../db/schema/index.js";
import { spendablePoints } from "./ledger.js";
import { heldBack } from "./points-read.js";
import { qualifyingAt, tierOrder, tierRules } from "./tiers.js";

type Cached = { tier: Tier; pointsBalance: number; pointsPending: number };

async function nextTier(db: Db, tier: Tier) {
  const next = (await tierRules(db)).find((r) => tierOrder(r.tier) === tierOrder(tier) + 1);
  return next ? { tier: next.tier, qualifying: next.threshold } : null;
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

// the cached balances on the Customer row are written with every movement; Qualifying Points are counted now
export async function pointsSummary(db: Db, customerId: string, cached: Cached, now: Date) {
  const expiry = await soonest(db, customerId, "available", pointsLot.expiresAt);
  const available = await soonest(db, customerId, "pending", pointsLot.availableAt);
  return {
    spendable: cached.pointsBalance,
    pending: cached.pointsPending,
    qualifying: await qualifyingAt(db, customerId, now),
    soonestExpiry: expiry && { points: expiry.points, expiresAt: expiry.at },
    soonestAvailable: available && { points: available.points, availableAt: available.at },
    nextTier: await nextTier(db, cached.tier),
    held: await heldBack(db, customerId, now),
    debt: (await spendablePoints(db, { id: customerId, pointsBalance: cached.pointsBalance }, now)).debt,
  };
}
