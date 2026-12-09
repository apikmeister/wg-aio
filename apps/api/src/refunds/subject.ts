import { and, eq, like, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { job, payment, pointsLot, pointsMovement } from "../db/schema/index.js";
import { paidOn } from "../jobs/bill.js";

type Reader = Pick<Db, "select">;

// a Refund Request is on exactly one of these
export type Subject = { jobId: string | null; carSaleId: string | null };

// the money taken on a Job (its Deposit too) or a car sale, and what went back
export async function paymentsOf(db: Reader, s: Subject) {
  if (!s.jobId) return paidOn(db, and(eq(payment.carSaleId, s.carSaleId!), eq(payment.kind, "car_sale")));
  const [row] = await db.select({ bookingId: job.bookingId }).from(job).where(eq(job.id, s.jobId));
  const balance = and(eq(payment.jobId, s.jobId), eq(payment.kind, "balance"));
  const deposit = row?.bookingId ? and(eq(payment.bookingId, row.bookingId), eq(payment.kind, "deposit")) : undefined;
  return paidOn(db, or(balance, deposit));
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
