import { eq, sql } from "drizzle-orm";
import { TIERS } from "@wg/contract";
import type { Tier } from "@wg/contract";
import type { AuditWriter } from "../audit.js";
import type { Db } from "../db/client.js";
import { customer, tierChange } from "../db/schema/index.js";
import { tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";
import { numberSettings } from "../settings.js";
import { addMonths } from "../time.js";

export type TierRule = { tier: Tier; threshold: number; discountPct: number; multiplier: number };
type Reader = Pick<Db, "select">;
type Writer = Pick<Db, "select" | "insert" | "update">;

// Silver first, Black last
export const tierOrder = (tier: Tier) => TIERS.indexOf(tier);

// every Tier's threshold, detailing discount and Points multiplier, from the Settings
export async function tierRules(db: Reader): Promise<TierRule[]> {
  const keys = TIERS.flatMap((t) => [`tier.${t}.threshold`, `tier.${t}.discount_pct`, `tier.${t}.multiplier`] as const);
  const v = await numberSettings(db, keys);
  return TIERS.map((tier) => ({
    tier,
    threshold: v[`tier.${tier}.threshold`],
    discountPct: v[`tier.${tier}.discount_pct`],
    multiplier: v[`tier.${tier}.multiplier`],
  }));
}

// the highest Tier these Qualifying Points reach
export const qualifiedTier = (rules: TierRule[], qualifying: number) =>
  rules.reduce((best, r) => (qualifying >= r.threshold ? r.tier : best), rules[0]!.tier);

// Points earned that count toward Tier in the 12 months up to `at`, less what was clawed back from them;
// records merged into this one count too, through their original Lots rather than the merged-in copies
export async function qualifyingAt(db: Reader, customerId: string, at: Date) {
  const from = addMonths(at, -12).toISOString();
  const to = at.toISOString();
  const inWindow = (lot: string) => {
    const l = sql.raw(lot);
    return sql`${l}.qualifying AND ${l}.earned_at > ${from}::timestamptz AND ${l}.earned_at <= ${to}::timestamptz`;
  };
  const records = sql`(WITH RECURSIVE merged(id) AS (
      SELECT ${customerId}::uuid
      UNION SELECT c.id FROM customer c JOIN merged ON c.merged_into_id = merged.id
    ) SELECT id FROM merged)`;
  const [row] = await db
    .select({
      points: sql<number>`(
        COALESCE((SELECT sum(l.amount) FROM points_lot l
            WHERE l.customer_id IN ${records} AND l.category <> 'merge_in' AND ${inWindow("l")}), 0)
        + COALESCE((SELECT sum(m.points) FROM points_movement m
            WHERE m.customer_id IN ${records} AND m.type = 'clawback' AND m.at <= ${to}::timestamptz
              AND EXISTS (SELECT 1 FROM points_movement_lot ml JOIN points_lot c ON c.id = ml.lot_id
                          WHERE ml.movement_id = m.id AND ${inWindow("c")})), 0)
      )::int`,
    })
    .from(customer)
    .where(eq(customer.id, customerId));
  return row?.points ?? 0;
}

export type TierDeps = { outbox: Outbox; audit: AuditWriter };
type Change = {
  customerId: string;
  from: Tier;
  to: Tier;
  reason: (typeof tierChange.$inferInsert)["reason"];
  at: Date;
  actorLoginId?: string | null;
};

// the caller holds the Customer's row lock
export async function changeTier(tx: Writer, deps: TierDeps, change: Change) {
  const { customerId, from, to, reason, at } = change;
  await tx.update(customer).set({ tier: to }).where(eq(customer.id, customerId));
  const [row] = await tx.insert(tierChange).values({ customerId, fromTier: from, toTier: to, reason, at }).returning();
  await deps.audit.write(
    {
      action: "tier.change",
      actorLoginId: change.actorLoginId ?? null,
      customerId,
      targetType: "tier_change",
      targetId: row!.id,
      before: { tier: from },
      after: { tier: to },
      reason,
    },
    {},
    tx,
  );
  const up = tierOrder(to) > tierOrder(from);
  const rule = (await tierRules(tx)).find((r) => r.tier === to)!;
  await tellCustomer(tx, deps.outbox, customerId, {
    event: "tier.change",
    template: up ? "tierUp" : "tierDown",
    values: { tier: TIER_NAMES[to], discount: String(rule.discountPct), multiplier: String(rule.multiplier) },
    params: { from, to, reason },
  });
}

// upgrades happen at once; downgrades wait for the monthly check
export async function raiseTier(
  tx: Writer,
  deps: TierDeps,
  r: { customerId: string; from: Tier; qualifying: number; at: Date; actorLoginId: string | null; reason?: "merge" },
) {
  const reached = qualifiedTier(await tierRules(tx), r.qualifying);
  if (tierOrder(reached) <= tierOrder(r.from)) return;
  await changeTier(tx, deps, {
    customerId: r.customerId,
    from: r.from,
    to: reached,
    reason: r.reason ?? "qualifying_up",
    at: r.at,
    actorLoginId: r.actorLoginId,
  });
}

export const TIER_NAMES: Record<Tier, string> = {
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
  black: "Black",
};
