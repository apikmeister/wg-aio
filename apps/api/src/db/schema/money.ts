import { ONLINE_METHODS } from "@wg/contract";
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { id, positive, timestamps, tstz } from "./columns.js";
import {
  checkoutPurpose,
  checkoutStatus,
  paymentChannel,
  paymentKind,
  paymentMethod,
  paymentStatus,
  refundRequestStatus,
} from "./enums.js";
import { booking } from "./bookings.js";
import { job } from "./jobs.js";
import { branch, company } from "./org.js";
import { pointsHold, voucher } from "./points.js";
import { carSale } from "./showroom.js";

const onlineMethods = sql.raw(ONLINE_METHODS.map((m) => `'${m}'`).join(", "));

export const payment = pgTable(
  "payment",
  {
    id: id(),
    // a Deposit before check-in
    bookingId: uuid().references(() => booking.id),
    jobId: uuid().references(() => job.id),
    carSaleId: uuid().references(() => carSale.id),
    companyId: uuid()
      .notNull()
      .references(() => company.id),
    branchId: uuid().references(() => branch.id),
    kind: paymentKind().notNull(),
    channel: paymentChannel().notNull(),
    method: paymentMethod().notNull(),
    // always positive, refund rows reduce totals
    amountSen: integer().notNull(),
    refundsPaymentId: uuid().references((): AnyPgColumn => payment.id),
    reference: text(),
    status: paymentStatus().notNull(),
    voidByLoginId: uuid(),
    voidApproverLoginId: uuid(),
    voidReason: text(),
    replacesPaymentId: uuid().references((): AnyPgColumn => payment.id),
    // null when paid online
    recordedByLoginId: uuid(),
    paidAt: tstz().notNull(),
    sourceKey: text().notNull().unique("payment_source_key"),
    ...timestamps,
  },
  (t) => [
    index().on(t.branchId, t.paidAt, t.method),
    index().on(t.jobId),
    index().on(t.bookingId),
    index().on(t.carSaleId),
    index().on(t.companyId),
    index().on(t.method),
    index().on(t.paidAt),
    index().on(t.refundsPaymentId),
    index().on(t.replacesPaymentId),
    check("payment_one_owner", sql`num_nonnulls(${t.bookingId}, ${t.jobId}, ${t.carSaleId}) = 1`),
    positive("payment_amount", t.amountSen),
    // no cash anywhere; each channel has its own methods
    check(
      "payment_channel_method",
      sql`(${t.channel} = 'counter' AND ${t.method} IN ('duitnow_qr', 'debit_card', 'credit_card'))
        OR (${t.channel} = 'online' AND ${t.method} IN (${onlineMethods}))
        OR (${t.channel} = 'showroom' AND ${t.method} IN ('bank_transfer', 'financing', 'card'))`,
    ),
    // car sales go through the showroom only, and aren't a Branch's money
    check(
      "payment_car_sale_showroom",
      sql`(${t.carSaleId} IS NOT NULL) = (${t.channel} = 'showroom') AND (${t.carSaleId} IS NULL OR ${t.branchId} IS NULL)`,
    ),
    check(
      "payment_kind_owner",
      sql`(${t.kind} <> 'deposit' OR ${t.bookingId} IS NOT NULL)
        AND (${t.kind} <> 'balance' OR ${t.jobId} IS NOT NULL)
        AND (${t.kind} <> 'car_sale' OR ${t.carSaleId} IS NOT NULL)
        AND (${t.kind} = 'refund') = (${t.refundsPaymentId} IS NOT NULL)`,
    ),
    check(
      "payment_void",
      sql`(${t.status} = 'voided') = (${t.voidByLoginId} IS NOT NULL AND ${t.voidApproverLoginId} IS NOT NULL AND ${t.voidReason} IS NOT NULL)`,
    ),
  ],
);

export const onlineCheckout = pgTable(
  "online_checkout",
  {
    id: id(),
    purpose: checkoutPurpose().notNull(),
    bookingId: uuid(),
    jobId: uuid(),
    amountSen: integer().notNull(),
    pointsHoldId: uuid().references(() => pointsHold.id),
    // the Voucher chosen for a Job's balance, used when the payment succeeds
    voucherId: uuid().references(() => voucher.id),
    expiresAt: tstz().notNull(),
    status: checkoutStatus().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.expiresAt),
    index().on(t.pointsHoldId),
    index().on(t.voucherId),
    // one open checkout per Booking, and per Job
    uniqueIndex("online_checkout_open_booking")
      .on(t.bookingId)
      .where(sql`${t.status} = 'open'`),
    uniqueIndex("online_checkout_open_job")
      .on(t.jobId)
      .where(sql`${t.status} = 'open'`),
    check("online_checkout_voucher", sql`${t.voucherId} IS NULL OR ${t.purpose} = 'job_balance'`),
    positive("online_checkout_amount", t.amountSen),
    check(
      "online_checkout_owner",
      sql`CASE ${t.purpose} WHEN 'deposit' THEN ${t.bookingId} IS NOT NULL AND ${t.jobId} IS NULL
        ELSE ${t.jobId} IS NOT NULL AND ${t.bookingId} IS NULL END`,
    ),
  ],
);

export const refundRequest = pgTable(
  "refund_request",
  {
    id: id(),
    jobId: uuid().references(() => job.id),
    carSaleId: uuid().references(() => carSale.id),
    amountSen: integer().notNull(),
    isFull: boolean().notNull(),
    reason: text().notNull(),
    raisedByLoginId: uuid().notNull(),
    status: refundRequestStatus().notNull(),
    decidedByLoginId: uuid(),
    decidedAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.jobId),
    index().on(t.carSaleId),
    index().on(t.status),
    check("refund_request_one_owner", sql`num_nonnulls(${t.jobId}, ${t.carSaleId}) = 1`),
    positive("refund_request_amount", t.amountSen),
  ],
);
