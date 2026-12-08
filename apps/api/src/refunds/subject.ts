import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { job, payment, pointsLot, pointsMovement } from "../db/schema/index.js";

type Reader = Pick<Db, "select">;

// a Refund Request is on exactly one of these
export type Subject = { jobId: string | null; carSaleId: string | null };

const sum = (rows: { amountSen: number }[]) => rows.reduce((total, r) => total + r.amountSen, 0);

// the money taken on a Job (its Deposit too) or a car sale, newest first with the Deposit last, and what went back
export async function paymentsOf(db: Reader, s: Subject) {
  let taken;
  if (s.jobId) {
    const [row] = await db.select({ bookingId: job.bookingId }).from(job).where(eq(job.id, s.jobId));
    const balance = and(eq(payment.jobId, s.jobId), eq(payment.kind, "balance"));
    taken = row?.bookingId
      ? sql`(${balance} OR (${payment.bookingId} = ${row.bookingId} AND ${payment.kind} = 'deposit'))`
      : balance;
  } else {
    taken = and(eq(payment.carSaleId, s.carSaleId!), eq(payment.kind, "car_sale"));
  }
  const paid = await db
    .select()
    .from(payment)
    .where(and(taken, eq(payment.status, "succeeded")))
    .orderBy(sql`${payment.kind} = 'deposit'`, desc(payment.paidAt), desc(payment.createdAt), desc(payment.id));
  const refunds = paid.length
    ? await db
        .select()
        .from(payment)
        .where(
          and(
            eq(payment.kind, "refund"),
            eq(payment.status, "succeeded"),
            inArray(
              payment.refundsPaymentId,
              paid.map((p) => p.id),
            ),
          ),
        )
    : [];
  return { paid, refunds, paidSen: sum(paid), refundedSen: sum(refunds) };
}

// the Lot the Job or the car sale earned, if it earned any
export async function earnedLot(db: Reader, s: Subject) {
  const [lot] = await db
    .select()
    .from(pointsLot)
    .where(
      s.jobId
        ? and(eq(pointsLot.jobId, s.jobId), eq(pointsLot.category, "job_payment"))
        : and(eq(pointsLot.carSaleId, s.carSaleId!), eq(pointsLot.category, "car_purchase")),
    );
  return lot;
}

export const refundKey = (requestId: string, paymentId: string) => `refund_request:${requestId}:${paymentId}`;

// the money one request sent back
export const refundsBy = (db: Reader, requestId: string) =>
  db
    .select()
    .from(payment)
    .where(like(payment.sourceKey, `refund_request:${requestId}:%`))
    .orderBy(payment.createdAt, payment.id);

export async function clawedBy(db: Reader, requestId: string) {
  const [row] = await db
    .select({ points: sql<number>`coalesce(sum(-${pointsMovement.points}), 0)::int` })
    .from(pointsMovement)
    .where(
      and(
        eq(pointsMovement.type, "clawback"),
        eq(pointsMovement.linkedType, "refund_request"),
        eq(pointsMovement.linkedId, requestId),
      ),
    );
  return row!.points;
}
