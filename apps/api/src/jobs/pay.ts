import { and, asc, eq, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { spendFromLots } from "../club/ledger.js";
import type { Taken } from "../club/ledger.js";
import { payment, voucher } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import type { Bill } from "./bill.js";
import { Conflict } from "./change.js";
import type { Writer } from "./change.js";

// who pays which bill, when, and how it's audited
export type Paying = { bill: Bill; now: Date; actorId: string; record: ActorAudit };

type PaymentRow = typeof payment.$inferSelect;
type Paid = Pick<PaymentRow, "channel" | "method" | "amountSen" | "recordedByLoginId" | "sourceKey">;

// the Spend comes out of the given Lots; the caller holds the Customer's row lock
export async function spendOnJob(
  tx: Writer,
  { bill, now, actorId, record }: Paying,
  taken: Taken[],
  sourceKey: string,
) {
  if (taken.every((t) => t.points === 0)) return;
  const { job } = bill;
  const spent = await spendFromLots(
    tx,
    {
      customerId: job.customerId,
      category: "detailing_checkout",
      companyId: bill.companyId,
      branchId: job.branchId,
      actorLoginId: actorId,
      linkedType: "job",
      linkedId: job.id,
      at: now,
      sourceKey,
    },
    taken,
  );
  await record(
    {
      action: "points.spend",
      targetType: "points_movement",
      targetId: spent.movementId,
      after: { jobId: job.id, points: spent.points, balanceAfter: spent.balanceAfter, lots: taken },
    },
    tx,
  );
}

export async function useVoucher(tx: Writer, { bill, record }: Paying, voucherId: string, valueSen: number) {
  const [used] = await tx
    .update(voucher)
    .set({ status: "used", usedOnJobId: bill.job.id, usedValueSen: valueSen })
    .where(and(eq(voucher.id, voucherId), eq(voucher.status, "active")))
    .returning({ id: voucher.id });
  if (!used) throw new Conflict("voucher-not-usable");
  await record(
    {
      action: "voucher.use",
      targetType: "voucher",
      targetId: voucherId,
      before: { status: "active" },
      after: { status: "used", jobId: bill.job.id, valueSen },
    },
    tx,
  );
}

// a balance payment, kept by the Company the Branch belongs to; the caller holds the Customer's row lock
export async function insertBalancePayment(tx: Writer, { bill, now, record }: Paying, paid: Paid) {
  // taken again after a void, it stands in for the oldest voided payment nothing has replaced yet
  const replacement = alias(payment, "replacement");
  const [voided] = await tx
    .select({ id: payment.id })
    .from(payment)
    .where(
      and(
        eq(payment.jobId, bill.job.id),
        eq(payment.kind, "balance"),
        eq(payment.status, "voided"),
        notExists(tx.select().from(replacement).where(eq(replacement.replacesPaymentId, payment.id))),
      ),
    )
    .orderBy(asc(payment.paidAt), asc(payment.id))
    .limit(1);
  const [row] = await tx
    .insert(payment)
    .values({
      jobId: bill.job.id,
      companyId: bill.companyId,
      branchId: bill.job.branchId,
      kind: "balance",
      status: "succeeded",
      paidAt: now,
      replacesPaymentId: voided?.id ?? null,
      ...paid,
    })
    .returning();
  await record(
    {
      action: "payment.create",
      targetType: "payment",
      targetId: row!.id,
      after: {
        kind: "balance",
        channel: paid.channel,
        method: paid.method,
        amountSen: paid.amountSen,
        jobId: bill.job.id,
        ...(voided ? { replacesPaymentId: voided.id } : {}),
      },
    },
    tx,
  );
  return row!;
}

export const paymentView = (p: PaymentRow) => ({
  id: p.id,
  kind: p.kind,
  channel: p.channel,
  method: p.method,
  amountSen: p.amountSen,
  status: p.status,
  paidAt: p.paidAt.toISOString(),
  voidReason: p.voidReason,
});
