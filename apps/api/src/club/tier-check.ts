import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { TIERS } from "@wg/contract";
import type { InTx } from "../bookings/no-shows.js";
import type { Db } from "../db/client.js";
import { customer, tierChange } from "../db/schema/index.js";
import { addMonths, mytAt, mytDay } from "../time.js";
import { changeTier, qualifiedTier, qualifyingAt, tierRank, tierRules } from "./tiers.js";
import type { TierDeps } from "./tiers.js";

// a missed month is caught up, but not forever
const MAX_CATCH_UP = 24;

// the monthly check runs on the 1st at 00:15 MYT; this is the latest one at or before now
export function tierCheckAt(now: Date) {
  const month = mytDay(now).slice(0, 7);
  const first = mytAt(`${month}-01`, "00:15");
  return first <= now ? first : addMonths(first, -1);
}

// downgrades only, one Tier at a time; an invited Black is left alone until its 12 months are up
export async function checkTiers(inTx: InTx, db: Pick<Db, "select">, deps: TierDeps, now: Date) {
  const latest = tierCheckAt(now);
  // someone the check hasn't seen yet starts at this month's
  await inTx((tx) => tx.update(customer).set({ tierCheckedAt: latest }).where(isNull(customer.tierCheckedAt)));
  const due = lt(customer.tierCheckedAt, latest);
  const waiting = await db
    .select({ id: customer.id })
    .from(customer)
    .where(and(due, isNull(customer.mergedIntoId)));
  if (!waiting.length) return;
  const rules = await tierRules(db);

  for (const { id } of waiting) {
    await inTx(async (tx) => {
      const [me] = await tx
        .select()
        .from(customer)
        .where(and(eq(customer.id, id), due))
        .for("update");
      if (!me) return;
      const [lastChange] = await tx
        .select({ at: tierChange.at })
        .from(tierChange)
        .where(eq(tierChange.customerId, id))
        .orderBy(desc(tierChange.at))
        .limit(1);
      let tier = me.tier;
      for (let at = addMonths(tierCheckAt(me.tierCheckedAt!), 1), n = 0; at <= latest && n < MAX_CATCH_UP; n++) {
        const held = me.blackInvitedUntil && tier === "black" && mytDay(at) < mytDay(me.blackInvitedUntil);
        // a Tier set after this check's moment already answers it
        const settled = lastChange && lastChange.at > at;
        if (tier !== "silver" && !held && !settled) {
          const reached = qualifiedTier(rules, await qualifyingAt(tx, id, at));
          if (tierRank(reached) < tierRank(tier)) {
            const lower = TIERS[tierRank(tier) - 1]!;
            await changeTier(tx, deps, { customerId: id, from: tier, to: lower, reason: "monthly_check", at });
            tier = lower;
          }
        }
        at = addMonths(at, 1);
      }
      await tx
        .update(customer)
        .set({ tierCheckedAt: latest, qualifyingPoints12m: await qualifyingAt(tx, id, now) })
        .where(eq(customer.id, id));
    });
  }
}
