import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { TIERS } from "@wg/contract";
import type { Tier } from "@wg/contract";
import type { InTx } from "../bookings/no-shows.js";
import { lockCustomer } from "../customers.js";
import type { Db } from "../db/client.js";
import { customer, tierChange } from "../db/schema/index.js";
import { addMonths } from "../time.js";
import { tierCheckAt } from "./schedule.js";
import { changeTier, qualifiedTier, qualifyingAt, tierOrder, tierRules } from "./tiers.js";
import type { TierDeps } from "./tiers.js";

// a missed month is caught up, but not forever
const MAX_CATCH_UP = 24;

// downgrades only, one Tier at a time; an invited Black is left alone until its 12 months are up
export async function checkTiers(inTx: InTx, db: Pick<Db, "select">, deps: TierDeps, now: Date) {
  const latest = tierCheckAt(now);
  const due = and(
    or(isNull(customer.tierCheckedAt), lt(customer.tierCheckedAt, latest)),
    isNull(customer.mergedIntoId),
  );
  // Silver has nowhere lower to go, so its check always passes
  await inTx((tx) =>
    tx
      .update(customer)
      .set({ tierCheckedAt: latest })
      .where(and(due, eq(customer.tier, "silver"))),
  );
  const waiting = await db.select({ id: customer.id }).from(customer).where(due);
  if (!waiting.length) return;
  const rules = await tierRules(db);

  for (const { id } of waiting) {
    await inTx(async (tx) => {
      const me = await lockCustomer(tx, id);
      if (me.tier === "silver" || (me.tierCheckedAt && me.tierCheckedAt >= latest)) return;
      const [lastChange] = await tx
        .select({ at: tierChange.at })
        .from(tierChange)
        .where(eq(tierChange.customerId, id))
        .orderBy(desc(tierChange.at))
        .limit(1);
      // a Customer added outside sign-up and the counter has been due since they were made
      const since = me.tierCheckedAt ?? tierCheckAt(me.createdAt < now ? me.createdAt : now);
      let tier: Tier = me.tier;
      for (let at = addMonths(since, 1), n = 0; at <= latest && n < MAX_CATCH_UP; at = addMonths(at, 1), n++) {
        const held = tier === "black" && me.blackInvitedUntil && at < me.blackInvitedUntil;
        // a Tier set after this check's moment already answers it
        const settled = lastChange && lastChange.at > at;
        if (tier !== "silver" && !held && !settled) {
          const reached = qualifiedTier(rules, await qualifyingAt(tx, id, at));
          if (tierOrder(reached) < tierOrder(tier)) {
            const lower: Tier = TIERS[tierOrder(tier) - 1]!;
            await changeTier(tx, deps, { customerId: id, from: tier, to: lower, reason: "monthly_check", at });
            tier = lower;
          }
        }
      }
      await tx
        .update(customer)
        .set({ tierCheckedAt: latest, qualifyingPoints12m: await qualifyingAt(tx, id, now) })
        .where(eq(customer.id, id));
    });
  }
}
