import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, gt, isNull, lt, min, sql, sum } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { clubPointsRoute, clubTierRoute, clubTierSeenRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import {
  company,
  customer,
  pointsHold,
  pointsHoldLot,
  pointsLot,
  pointsMovement,
  tierChange,
} from "../db/schema/index.js";
import { addDays, mytAt, mytDay } from "../time.js";
import { spendablePoints } from "./ledger.js";
import { memberCustomerId } from "./member.js";
import { movementLabel } from "./messages.js";
import { lotLive } from "./schedule.js";
import { qualifyingAt, tierOrder, tierRules } from "./tiers.js";

const HISTORY = 100;
// the same window as the first expiry reminder
const EXPIRING_DAYS = 30;

type Reader = Pick<Db, "select">;
type CustomerRow = typeof customer.$inferSelect;

export async function heldPoints(db: Reader, customerId: string, now: Date) {
  const [held] = await db
    .select({ points: sql<number>`coalesce(sum(${pointsHoldLot.points}), 0)::int` })
    .from(pointsHoldLot)
    .innerJoin(pointsHold, eq(pointsHold.id, pointsHoldLot.holdId))
    .where(and(eq(pointsHold.customerId, customerId), eq(pointsHold.status, "held"), gt(pointsHold.expiresAt, now)));
  return held!.points;
}

// what can't be spent for now and why: a payment in progress, or a Lot frozen by a Refund Request
export async function heldBack(db: Reader, customerId: string, now: Date) {
  const [paying] = await db
    .select({ points: sql<number>`coalesce(sum(${pointsHoldLot.points}), 0)::int`, until: min(pointsHold.expiresAt) })
    .from(pointsHoldLot)
    .innerJoin(pointsHold, eq(pointsHold.id, pointsHoldLot.holdId))
    .where(and(eq(pointsHold.customerId, customerId), eq(pointsHold.status, "held"), gt(pointsHold.expiresAt, now)));
  const [frozen] = await db
    .select({ points: sql<number>`coalesce(sum(${pointsLot.remaining}), 0)::int` })
    .from(pointsLot)
    .where(and(eq(pointsLot.customerId, customerId), eq(pointsLot.status, "frozen")));
  return [
    ...(paying!.points > 0
      ? [{ points: paying!.points, reason: "payment" as const, until: paying!.until?.toISOString() ?? null }]
      : []),
    ...(frozen!.points > 0 ? [{ points: frozen!.points, reason: "refund_request" as const, until: null }] : []),
  ];
}

export const recentMovements = (db: Reader, customerId: string) =>
  db
    .select({ m: pointsMovement, companyName: company.displayName })
    .from(pointsMovement)
    .innerJoin(company, eq(company.id, pointsMovement.companyId))
    .where(eq(pointsMovement.customerId, customerId))
    .orderBy(desc(pointsMovement.at), desc(pointsMovement.id))
    .limit(HISTORY);

export const tierHistory = (db: Reader, customerId: string) =>
  db
    .select()
    .from(tierChange)
    .where(eq(tierChange.customerId, customerId))
    .orderBy(desc(tierChange.at), desc(tierChange.createdAt));

// when a Black invite still holds the Tier, the day it runs out
export const blackHeldUntil = (me: CustomerRow, now: Date) =>
  me.tier === "black" && me.blackInvitedUntil && me.blackInvitedUntil > now ? me.blackInvitedUntil : null;

async function pointsView(db: Db, customerId: string, now: Date) {
  const [me] = await db.select().from(customer).where(eq(customer.id, customerId));
  const mine = eq(pointsLot.customerId, customerId);
  const left = gt(pointsLot.remaining, 0);
  const grouped = (at: typeof pointsLot.availableAt | typeof pointsLot.expiresAt, where: SQL | undefined) =>
    db
      .select({ at, points: sum(pointsLot.remaining).mapWith(Number) })
      .from(pointsLot)
      .where(where)
      .groupBy(at)
      .orderBy(asc(at));

  const pending = await grouped(pointsLot.availableAt, and(mine, left, eq(pointsLot.status, "pending")));
  const afterLastDay = mytAt(addDays(mytDay(now), EXPIRING_DAYS + 1));
  const expiring = await grouped(
    pointsLot.expiresAt,
    and(mine, left, eq(pointsLot.status, "available"), lotLive(now), lt(pointsLot.expiresAt, afterLastDay)),
  );
  const [frozen] = await db
    .select({ points: sql<number>`coalesce(sum(${pointsLot.remaining}), 0)::int` })
    .from(pointsLot)
    .where(and(mine, eq(pointsLot.status, "frozen")));
  const onHold = await heldPoints(db, customerId, now);
  const movements = await recentMovements(db, customerId);

  const { spendable, debt } = await spendablePoints(db, me!, now);
  const language = me!.messageLanguage;
  return {
    balance: me!.pointsBalance,
    spendable,
    pendingTotal: me!.pointsPending,
    pending: pending.map((p) => ({ points: p.points, availableAt: p.at.toISOString() })),
    onHold,
    frozen: frozen!.points,
    expiringSoon: expiring.map((p) => ({ points: p.points, expiresAt: p.at.toISOString() })),
    debt,
    language,
    movements: movements.map(({ m, companyName }) => ({
      id: m.id,
      type: m.type,
      category: m.category,
      points: m.points,
      balanceAfter: m.balanceAfter,
      at: m.at.toISOString(),
      company: { id: m.companyId, name: companyName },
      label: movementLabel(m.category, language),
    })),
  };
}

async function tierView(db: Db, customerId: string, now: Date) {
  const [me] = await db.select().from(customer).where(eq(customer.id, customerId));
  const rules = await tierRules(db);
  const qualifying = await qualifyingAt(db, customerId, now);
  const above = rules.find((r) => tierOrder(r.tier) === tierOrder(me!.tier) + 1);
  const changes = await tierHistory(db, customerId);
  const unseen = changes.find((c) => !c.seenAt && tierOrder(c.toTier) > tierOrder(c.fromTier));
  const heldUntil = blackHeldUntil(me!, now);
  return {
    tier: me!.tier,
    qualifying,
    heldUntil: heldUntil?.toISOString() ?? null,
    next: above
      ? { tier: above.tier, threshold: above.threshold, needed: Math.max(0, above.threshold - qualifying) }
      : null,
    tiers: rules,
    moment: unseen ? { fromTier: unseen.fromTier, toTier: unseen.toTier, at: unseen.at.toISOString() } : null,
    history: changes.map((c) => ({ fromTier: c.fromTier, toTier: c.toTier, reason: c.reason, at: c.at.toISOString() })),
  };
}

// a Customer only ever sees their own Points and Tier
export function clubPointsRoutes(app: OpenAPIHono<AppEnv>, { db, clock }: Pick<Deps, "db" | "clock">) {
  app.openapi(clubPointsRoute, async (c) => c.json(await pointsView(db, memberCustomerId(c), await clock.now()), 200));

  app.openapi(clubTierRoute, async (c) => c.json(await tierView(db, memberCustomerId(c), await clock.now()), 200));

  app.openapi(clubTierSeenRoute, async (c) => {
    const customerId = memberCustomerId(c);
    const now = await clock.now();
    await db
      .update(tierChange)
      .set({ seenAt: now })
      .where(and(eq(tierChange.customerId, customerId), isNull(tierChange.seenAt)));
    return c.json(await tierView(db, customerId, now), 200);
  });
}
