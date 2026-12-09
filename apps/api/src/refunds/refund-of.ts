import type { RefundKind } from "@wg/contract";
import { and, eq, like, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "../db/client.js";
import { job, payment, pointsLot, pointsMovement, refundRequest } from "../db/schema/index.js";
import { paidOn } from "../jobs/bill.js";

type Reader = Pick<Db, "select">;

// a Refund Request is on exactly one Job or one car sale
export type RefundOf = { kind: RefundKind; id: string };

export const refundOf = (r: { jobId?: string | null; carSaleId?: string | null }): RefundOf =>
  r.jobId ? { kind: "job", id: r.jobId } : { kind: "car_sale", id: r.carSaleId! };

// matches a row by whichever of its two columns points at it
export const isOn = (of: RefundOf, columns: Record<RefundKind, AnyPgColumn>) => eq(columns[of.kind], of.id);

export const idsOf = (of: RefundOf) => (of.kind === "job" ? { jobId: of.id } : { carSaleId: of.id });

export const linkedTo = (of: RefundOf) =>
  and(eq(pointsMovement.linkedType, of.kind), eq(pointsMovement.linkedId, of.id));

export const requestsOn = (of: RefundOf) => isOn(of, { job: refundRequest.jobId, car_sale: refundRequest.carSaleId });

const EARNED = { job: "job_payment", car_sale: "car_purchase" } as const;

// the money taken on a Job (its Deposit too) or a car sale, and what went back
export async function paymentsOf(db: Reader, of: RefundOf) {
  if (of.kind === "car_sale") return paidOn(db, and(eq(payment.carSaleId, of.id), eq(payment.kind, "car_sale")));
  const [row] = await db.select({ bookingId: job.bookingId }).from(job).where(eq(job.id, of.id));
  const balance = and(eq(payment.jobId, of.id), eq(payment.kind, "balance"));
  const deposit = row?.bookingId ? and(eq(payment.bookingId, row.bookingId), eq(payment.kind, "deposit")) : undefined;
  return paidOn(db, or(balance, deposit));
}

// the Lot the Job or the car sale earned, if it earned any
export async function earnedLot(db: Reader, of: RefundOf) {
  const [lot] = await db
    .select()
    .from(pointsLot)
    .where(
      and(isOn(of, { job: pointsLot.jobId, car_sale: pointsLot.carSaleId }), eq(pointsLot.category, EARNED[of.kind])),
    );
  return lot;
}

// with "%" for the payment it matches every refund the request made
export const refundKey = (requestId: string, paymentId: string) => `refund_request:${requestId}:${paymentId}`;

// the money one request sent back
export const refundsBy = (db: Reader, requestId: string) =>
  db
    .select()
    .from(payment)
    .where(like(payment.sourceKey, refundKey(requestId, "%")))
    .orderBy(payment.createdAt, payment.id);

// the Points the matching requests moved, clawed back or returned, as a positive number
async function movedBy(db: Reader, type: "clawback" | "return", requests: SQL | undefined) {
  const [row] = await db
    .select({ points: sql<number>`coalesce(sum(abs(${pointsMovement.points})), 0)::int` })
    .from(pointsMovement)
    .innerJoin(refundRequest, eq(refundRequest.id, pointsMovement.linkedId))
    .where(and(eq(pointsMovement.type, type), eq(pointsMovement.linkedType, "refund_request"), requests));
  return row!.points;
}

export const clawedBack = (db: Reader, requests: SQL | undefined) => movedBy(db, "clawback", requests);
export const returnedBy = (db: Reader, requests: SQL | undefined) => movedBy(db, "return", requests);
