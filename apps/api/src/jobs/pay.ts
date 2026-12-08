import { and, eq, gte, sql } from "drizzle-orm";
import { customer, payment, pointsLot, pointsMovement, pointsMovementLot, voucher } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { freeLots } from "./bill.js";
import type { Bill } from "./bill.js";
import { Conflict } from "./change.js";
import type { Writer } from "./change.js";

export type Taken = { lotId: string; points: number };

// who pays which bill, when, and how it's audited
export type Paying = { bill: Bill; now: Date; actorId: string; record: ActorAudit };

type PaymentRow = typeof payment.$inferSelect;
type Paid = Pick<PaymentRow, "channel" | "method" | "amountSen" | "recordedByLoginId" | "sourceKey">;

// the Lots that expire soonest, leaving alone what's on hold
export async function pickLots(tx: Writer, customerId: string, points: number, now: Date) {
  const taken: Taken[] = [];
  let wanted = points;
  for (const lot of await freeLots(tx, customerId, now)) {
    if (wanted === 0) break;
    const take = Math.min(lot.free, wanted);
    taken.push({ lotId: lot.id, points: take });
    wanted -= take;
  }
  if (wanted > 0) throw new Conflict("not-enough-points");
  return taken;
}

// takes the picked Points out of their Lots, closing any it empties
export async function drawFromLots(tx: Writer, taken: Taken[]) {
  for (const t of taken) {
    const [lot] = await tx
      .update(pointsLot)
      .set({
        remaining: sql`${pointsLot.remaining} - ${t.points}`,
        status: sql`CASE WHEN ${pointsLot.remaining} = ${t.points} THEN 'closed'::lot_status ELSE ${pointsLot.status} END`,
      })
      // a frozen Lot can't be spent, even if it was held before the freeze
      .where(and(eq(pointsLot.id, t.lotId), eq(pointsLot.status, "available"), gte(pointsLot.remaining, t.points)))
      .returning({ id: pointsLot.id });
    if (!lot) throw new Conflict("not-enough-points");
  }
}

// the Spend comes out of the given Lots; the caller holds the Customer's row lock
export async function spendOnJob(
  tx: Writer,
  { bill, now, actorId, record }: Paying,
  taken: Taken[],
  sourceKey: string,
) {
  const points = taken.reduce((sum, t) => sum + t.points, 0);
  if (points === 0) return;
  await drawFromLots(tx, taken);
  const { job } = bill;
  const [me] = await tx
    .update(customer)
    .set({ pointsBalance: sql`${customer.pointsBalance} - ${points}` })
    .where(eq(customer.id, job.customerId))
    .returning({ balance: customer.pointsBalance });
  const [movement] = await tx
    .insert(pointsMovement)
    .values({
      customerId: job.customerId,
      type: "spend",
      category: "detailing_checkout",
      points: -points,
      balanceAfter: me!.balance,
      companyId: bill.companyId,
      branchId: job.branchId,
      actorLoginId: actorId,
      linkedType: "job",
      linkedId: job.id,
      at: now,
      sourceKey,
    })
    .returning({ id: pointsMovement.id });
  await tx
    .insert(pointsMovementLot)
    .values(taken.map((t) => ({ movementId: movement!.id, lotId: t.lotId, points: -t.points })));
  await record(
    {
      action: "points.spend",
      targetType: "points_movement",
      targetId: movement!.id,
      after: { jobId: job.id, points, balanceAfter: me!.balance, lots: taken },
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

// a balance payment, kept by the Company the Branch belongs to
export async function insertBalancePayment(tx: Writer, { bill, now, record }: Paying, paid: Paid) {
  const [row] = await tx
    .insert(payment)
    .values({
      jobId: bill.job.id,
      companyId: bill.companyId,
      branchId: bill.job.branchId,
      kind: "balance",
      status: "succeeded",
      paidAt: now,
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
