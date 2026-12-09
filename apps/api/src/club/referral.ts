import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, sql } from "drizzle-orm";
import { clubReferralRoute } from "@wg/contract";
import type { REFERRAL_OUTCOMES } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { AuditWriter } from "../audit.js";
import type { CustomerLogin } from "../auth/logins.js";
import type { Config } from "../config.js";
import { lockCustomer } from "../customers.js";
import type { Db } from "../db/client.js";
import { customer, pointsLot, referral } from "../db/schema/index.js";
import { mytIso } from "../time.js";
import { ownCustomer } from "./member.js";

type Outcome = (typeof REFERRAL_OUTCOMES)[number];
type Given = { code: string; via: "link" | "code_at_signup" };

// a code given at sign-up counts only before the first Job is Collected, from one referrer, never one's own
export async function captureReferral(
  deps: { db: Db; audit: AuditWriter },
  who: CustomerLogin,
  given: Given,
  ctx: { clientIp?: string | undefined },
): Promise<Outcome> {
  return deps.db.transaction(async (tx) => {
    // the same lock the first collection takes, so a Referral can't slip in beside it
    const me = await lockCustomer(tx, who.customerId);
    const [referrer] = await tx.select().from(customer).where(eq(customer.referralCode, given.code.toUpperCase()));
    // a record merged into this one, phone and all, is still the Customer's own
    if (referrer && (referrer.id === me.id || referrer.mergedIntoId === me.id)) return "own-code";
    if (!referrer || referrer.mergedIntoId) return "unknown-code";
    if (me.referredByCustomerId) return "already-referred";
    if (me.firstJobCollectedAt) return "after-first-job";

    const [row] = await tx
      .insert(referral)
      .values({
        referrerCustomerId: referrer.id,
        newCustomerId: me.id,
        capturedVia: given.via,
        status: "waiting_first_job",
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return "already-referred";
    await tx.update(customer).set({ referredByCustomerId: referrer.id }).where(eq(customer.id, me.id));
    await deps.audit.write(
      {
        action: "referral.captured",
        actorLoginId: who.loginId,
        customerId: me.id,
        targetType: "referral",
        targetId: row.id,
        after: { referrerCustomerId: referrer.id, via: given.via },
      },
      ctx,
      tx,
    );
    return "applied";
  });
}

const nameOrNull = (name: string) => name || null;

export function referralRoutes(app: OpenAPIHono<AppEnv>, config: Config, { db }: Deps) {
  app.openapi(clubReferralRoute, async (c) => {
    const me = await ownCustomer(db, c);
    const customerId = me.id;
    const [by] = me.referredByCustomerId
      ? await db.select({ name: customer.name }).from(customer).where(eq(customer.id, me.referredByCustomerId))
      : [];
    // what each Referral earned this Customer as the referrer
    const earned = db
      .select({ referralId: pointsLot.referralId, points: sql<number>`sum(${pointsLot.amount})::int`.as("points") })
      .from(pointsLot)
      .where(and(eq(pointsLot.customerId, customerId), eq(pointsLot.category, "referral_referrer")))
      .groupBy(pointsLot.referralId)
      .as("earned");
    const joined = await db
      .select({
        name: customer.name,
        joinedAt: referral.createdAt,
        status: referral.status,
        points: sql<number>`coalesce(${earned.points}, 0)`,
      })
      .from(referral)
      .innerJoin(customer, eq(customer.id, referral.newCustomerId))
      .leftJoin(earned, eq(earned.referralId, referral.id))
      .where(eq(referral.referrerCustomerId, customerId))
      .orderBy(desc(referral.id));

    return c.json(
      {
        code: me.referralCode,
        link: `${config.origins.root}/?ref=${me.referralCode}`,
        referredBy: by ? { name: nameOrNull(by.name) } : null,
        joined: joined.map((j) => ({
          name: nameOrNull(j.name),
          joinedAt: mytIso(j.joinedAt),
          status: j.status,
          points: j.points,
        })),
        pointsEarned: joined.reduce((sum, j) => sum + j.points, 0),
      },
      200,
    );
  });
}
