import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { InTx } from "../bookings/no-shows.js";
import { lockCustomer } from "../customers.js";
import type { Db } from "../db/client.js";
import { customer, pointsLot, pointsMovement, pointsMovementLot } from "../db/schema/index.js";
import { tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";
import { DAY, mytDay } from "../time.js";
import { dayOnly } from "./messages.js";
import { expiryRunAt, liveFrom, lotLive, reminderAt } from "./schedule.js";

type Reader = Pick<Db, "select" | "selectDistinct">;

const customersWith = async (db: Reader, where: ReturnType<typeof and>) =>
  (await db.selectDistinct({ id: pointsLot.customerId }).from(pointsLot).where(where)).map((r) => r.id);

// spelled out, since drizzle leaves a lone table's columns unqualified inside subqueries
const notHeld = sql`NOT EXISTS (SELECT 1 FROM points_hold_lot hl JOIN points_hold h ON h.id = hl.hold_id
  WHERE hl.lot_id = points_lot.id AND h.status = 'held')`;

// a Referral Lot waits until the new Customer's first Job Lot has become spendable
const firstJobLotSpendable = sql`NOT EXISTS (
  SELECT 1 FROM referral r
  JOIN LATERAL (SELECT j.status FROM points_lot j WHERE j.customer_id = r.new_customer_id
    AND j.category = 'job_payment' ORDER BY j.earned_at, j.id LIMIT 1) first ON true
  WHERE r.id = points_lot.referral_id AND first.status IN ('pending', 'frozen'))`;

// Pending Lots whose time has come become spendable, Job and car Lots before the Referral Lots that follow them
export async function releasePending(inTx: InTx, db: Reader, audit: AuditWriter, now: Date) {
  for (const referrals of [false, true]) {
    const due = and(
      eq(pointsLot.status, "pending"),
      lte(pointsLot.availableAt, now),
      referrals ? and(isNotNull(pointsLot.referralId), firstJobLotSpendable) : isNull(pointsLot.referralId),
    );
    for (const customerId of await customersWith(db, due)) {
      await inTx(async (tx) => {
        await lockCustomer(tx, customerId);
        const lots = await tx
          .update(pointsLot)
          .set({ status: "available" })
          .where(and(eq(pointsLot.customerId, customerId), due))
          .returning();
        const points = lots.reduce((s, l) => s + l.remaining, 0);
        if (!lots.length) return;
        await tx
          .update(customer)
          .set({
            pointsBalance: sql`${customer.pointsBalance} + ${points}`,
            pointsPending: sql`${customer.pointsPending} - ${points}`,
          })
          .where(eq(customer.id, customerId));
        for (const lot of lots) {
          await audit.write(
            {
              action: "points.available",
              actorLoginId: null,
              customerId,
              targetType: "points_lot",
              targetId: lot.id,
              before: { status: "pending" },
              after: { status: "available", points: lot.remaining },
            },
            {},
            tx,
          );
        }
      });
    }
  }
}

// what's left in each Lot past its expiry day goes, oldest first; a Lot on hold waits for the hold to end
export async function expireLots(inTx: InTx, db: Reader, audit: AuditWriter, now: Date) {
  const run = expiryRunAt(now);
  const due = and(
    eq(pointsLot.status, "available"),
    gt(pointsLot.remaining, 0),
    lt(pointsLot.expiresAt, liveFrom(now)),
    notHeld,
  );
  for (const customerId of await customersWith(db, due)) {
    await inTx(async (tx) => {
      const me = await lockCustomer(tx, customerId);
      const lots = await tx
        .select()
        .from(pointsLot)
        .where(and(eq(pointsLot.customerId, customerId), due))
        .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.earnedAt), asc(pointsLot.id));
      let balance = me.pointsBalance;
      for (const lot of lots) {
        await tx.update(pointsLot).set({ remaining: 0, status: "closed" }).where(eq(pointsLot.id, lot.id));
        balance -= lot.remaining;
        const [movement] = await tx
          .insert(pointsMovement)
          .values({
            customerId,
            type: "expire",
            category: "scheduled_expiry",
            points: -lot.remaining,
            balanceAfter: balance,
            companyId: lot.companyId,
            linkedType: "points_lot",
            linkedId: lot.id,
            at: run,
            sourceKey: `expire:${lot.id}`,
          })
          .returning({ id: pointsMovement.id });
        await tx.insert(pointsMovementLot).values({ movementId: movement!.id, lotId: lot.id, points: -lot.remaining });
        await audit.write(
          {
            action: "points.expire",
            actorLoginId: null,
            customerId,
            targetType: "points_lot",
            targetId: lot.id,
            after: { points: lot.remaining, balanceAfter: balance },
          },
          {},
          tx,
        );
      }
      if (lots.length) await tx.update(customer).set({ pointsBalance: balance }).where(eq(customer.id, customerId));
    });
  }
}

// the latest of the 30- and 7-day reminders whose time has come
export const lastReminderDue = (expiresAt: Date, now: Date) =>
  ([30, 7] as const).findLast((d) => reminderAt(expiresAt, d) <= now);

// one missed while the 7-day one is due isn't sent late
function reminderDue(lot: Pick<typeof pointsLot.$inferSelect, "expiresAt" | "expiryRemindedDays">, now: Date) {
  const days = lastReminderDue(lot.expiresAt, now);
  if (!days || (lot.expiryRemindedDays !== null && lot.expiryRemindedDays <= days)) return undefined;
  return days;
}

// what expires on one day, 30 and 7 days before, sent at 10:00
export async function remindExpiring(inTx: InTx, db: Reader, outbox: Outbox, now: Date) {
  const soon = and(
    eq(pointsLot.status, "available"),
    gt(pointsLot.remaining, 0),
    lotLive(now),
    lte(pointsLot.expiresAt, new Date(now.getTime() + 31 * DAY)),
    or(isNull(pointsLot.expiryRemindedDays), eq(pointsLot.expiryRemindedDays, 30)),
  );
  // most of these were reminded at 30 days and wait for the 7-day one, so only open a transaction when one is due
  const candidates = await db
    .select({
      customerId: pointsLot.customerId,
      expiresAt: pointsLot.expiresAt,
      expiryRemindedDays: pointsLot.expiryRemindedDays,
    })
    .from(pointsLot)
    .where(soon);
  const due = new Set(candidates.filter((l) => reminderDue(l, now)).map((l) => l.customerId));
  for (const customerId of due) {
    await inTx(async (tx) => {
      const lots = await tx
        .select()
        .from(pointsLot)
        .where(and(eq(pointsLot.customerId, customerId), soon))
        .orderBy(asc(pointsLot.expiresAt));
      const byDay = new Map<string, { days: number; ids: string[]; points: number; expiresAt: Date }>();
      for (const lot of lots) {
        const days = reminderDue(lot, now);
        if (!days) continue;
        const day = `${mytDay(lot.expiresAt)}:${days}`;
        const group = byDay.get(day) ?? { days, ids: [], points: 0, expiresAt: lot.expiresAt };
        group.ids.push(lot.id);
        group.points += lot.remaining;
        byDay.set(day, group);
      }
      for (const { days, ids, points, expiresAt } of byDay.values()) {
        const claimed = await tx
          .update(pointsLot)
          .set({ expiryRemindedDays: days })
          .where(
            and(
              inArray(pointsLot.id, ids),
              or(isNull(pointsLot.expiryRemindedDays), gt(pointsLot.expiryRemindedDays, days)),
            ),
          )
          .returning({ id: pointsLot.id });
        if (!claimed.length) continue;
        await tellCustomer(tx, outbox, customerId, {
          event: "points.expiring",
          template: "pointsExpiring",
          values: { points: points.toLocaleString("en-US"), date: dayOnly(expiresAt) },
          params: { points, expiresAt: expiresAt.toISOString(), daysBefore: days },
        });
      }
    });
  }
}
