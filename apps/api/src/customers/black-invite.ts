import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { blackInviteRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { changeTier } from "../club/tiers.js";
import { lockCustomer } from "../customers.js";
import { customer, tierChange } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import { addMonths, mytIso } from "../time.js";

const HELD_MONTHS = 12;

// the Owner's invitation holds Black for a year; sending it again renews it from today
export function blackInviteRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(blackInviteRoute, async (c) => {
    const { id } = c.req.valid("param");
    const who = permittedActor(c, "tier.inviteBlack", { customerId: id });
    if ("refused" in who) return who.refused;
    const [found] = await db.select({ id: customer.id }).from(customer).where(eq(customer.id, id));
    if (!found) return problem(c, 404, "not-found");

    const now = await clock.now();
    const until = addMonths(now, HELD_MONTHS);
    const record = actorAudit(c, audit, { branchId: null, customerId: id });
    const refused = await commitOrConflict(db, async (tx) => {
      const me = await lockCustomer(tx, id);
      if (me.mergedIntoId) throw new Conflict("already-merged");
      // a renewal isn't a Tier change the Customer gets told about, just a line in the history
      if (me.tier === "black") {
        const [line] = await tx
          .insert(tierChange)
          .values({ customerId: id, fromTier: "black", toTier: "black", reason: "black_invite", at: now })
          .returning();
        await record(
          {
            action: "tier.change",
            targetType: "tier_change",
            targetId: line!.id,
            before: { tier: "black" },
            after: { tier: "black" },
            reason: "black_invite",
          },
          tx,
        );
      } else {
        await changeTier(tx, deps, {
          customerId: id,
          from: me.tier,
          to: "black",
          reason: "black_invite",
          at: now,
          actorLoginId: who.actor.id,
        });
      }
      await tx.update(customer).set({ blackInvitedUntil: until }).where(eq(customer.id, id));
      await record(
        {
          action: "tier.black_invite",
          targetType: "customer",
          targetId: id,
          before: { tier: me.tier, heldUntil: me.blackInvitedUntil && mytIso(me.blackInvitedUntil) },
          after: { tier: "black", heldUntil: mytIso(until) },
        },
        tx,
      );
    });
    if (refused) return problem(c, 409, refused);
    return c.json({ tier: "black" as const, heldUntil: mytIso(until) }, 200);
  });
}
