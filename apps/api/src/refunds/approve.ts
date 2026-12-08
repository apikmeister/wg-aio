import { and, asc, eq, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { creditLot } from "../club/ledger.js";
import { liveFrom } from "../club/schedule.js";
import { qualifyingAt } from "../club/tiers.js";
import { lockCustomer } from "../customers.js";
import {
  carSale,
  customer,
  listing,
  ownershipTransfer,
  payment,
  pointsLot,
  pointsMovement,
  pointsMovementLot,
  refundRequest,
  vehicle,
  voucher,
} from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { earnedLot, paymentsOf, refundKey } from "./subject.js";
import type { Subject } from "./subject.js";

export type RefundRow = typeof refundRequest.$inferSelect;

export type Approving = {
  request: RefundRow;
  customerId: string;
  branchId: string | null;
  actorId: string;
  now: Date;
  record: ActorAudit;
  audit: AuditWriter;
  clientIp?: string | undefined;
};

const subjectOf = (r: RefundRow): Subject => ({ jobId: r.jobId, carSaleId: r.carSaleId });

// each payment gives back what it still can, newest first and the Deposit last
async function sendMoneyBack(tx: Writer, a: Approving) {
  const { request: r } = a;
  const money = await paymentsOf(tx, subjectOf(r));
  let left = r.amountSen;
  for (const p of money.paid) {
    if (left === 0) break;
    const already = money.refunds.filter((x) => x.refundsPaymentId === p.id).reduce((s, x) => s + x.amountSen, 0);
    const amountSen = Math.min(p.amountSen - already, left);
    if (amountSen <= 0) continue;
    left -= amountSen;
    const [row] = await tx
      .insert(payment)
      .values({
        jobId: r.jobId,
        carSaleId: r.carSaleId,
        companyId: p.companyId,
        branchId: p.branchId,
        kind: "refund",
        channel: p.channel,
        method: p.method,
        amountSen,
        refundsPaymentId: p.id,
        status: "succeeded",
        recordedByLoginId: a.actorId,
        paidAt: a.now,
        sourceKey: refundKey(r.id, p.id),
      })
      .returning();
    await a.record(
      {
        action: "payment.refund",
        targetType: "payment",
        targetId: row!.id,
        after: {
          kind: "refund",
          method: row!.method,
          amountSen,
          refundsPaymentId: p.id,
          refundRequestId: r.id,
          ...(r.jobId ? { jobId: r.jobId } : { carSaleId: r.carSaleId }),
        },
        reason: r.reason,
      },
      tx,
    );
  }
  if (left > 0) throw new Conflict("refund-over-paid");
  return money.paidSen;
}

// what earlier requests on the same Job or sale already took back
async function clawedBefore(tx: Writer, r: RefundRow) {
  const [row] = await tx
    .select({ points: sql<number>`coalesce(sum(-${pointsMovement.points}), 0)::int` })
    .from(pointsMovement)
    .innerJoin(refundRequest, eq(refundRequest.id, pointsMovement.linkedId))
    .where(
      and(
        eq(pointsMovement.type, "clawback"),
        eq(pointsMovement.linkedType, "refund_request"),
        r.jobId ? eq(refundRequest.jobId, r.jobId) : eq(refundRequest.carSaleId, r.carSaleId!),
      ),
    );
  return row!.points;
}

// unfreezes the sale's own Lot and takes the clawback out of it; whatever it can't cover becomes Points Debt
async function clawBack(tx: Writer, a: Approving, paidSen: number) {
  const { request: r, now } = a;
  const lot = await earnedLot(tx, subjectOf(r));
  if (!lot) return 0;
  const owed = lot.amount - (await clawedBefore(tx, r));
  const points = r.isFull ? owed : Math.min(owed, Math.floor((lot.amount * r.amountSen) / paidSen));

  const frozen = lot.status === "frozen";
  const status = frozen ? (lot.availableAt <= now ? "available" : "pending") : lot.status;
  const taken = Math.min(lot.remaining, Math.max(points, 0));
  const remaining = lot.remaining - taken;
  // what the Lot now adds to the cached balance or Pending, against what it added before
  const delta = remaining - (frozen ? 0 : lot.remaining);
  await tx
    .update(pointsLot)
    .set({ remaining, status: remaining === 0 ? "closed" : status })
    .where(eq(pointsLot.id, lot.id));

  const me = await lockCustomer(tx, a.customerId);
  const shortfall = Math.max(points, 0) - taken;
  const balance = me.pointsBalance + (status === "available" ? delta : 0) - shortfall;
  const pending = me.pointsPending + (status === "pending" ? delta : 0);
  await tx.update(customer).set({ pointsBalance: balance, pointsPending: pending }).where(eq(customer.id, me.id));
  if (points <= 0) return 0;

  const [movement] = await tx
    .insert(pointsMovement)
    .values({
      customerId: me.id,
      type: "clawback",
      category: r.jobId ? "job_refund" : "car_sale_cancellation",
      points: -points,
      balanceAfter: balance,
      companyId: lot.companyId,
      branchId: a.branchId,
      actorLoginId: r.raisedByLoginId,
      approverLoginId: a.actorId,
      reason: r.reason,
      linkedType: "refund_request",
      linkedId: r.id,
      at: now,
      sourceKey: `clawback:refund_request:${r.id}`,
    })
    .returning({ id: pointsMovement.id });
  // linked to the Lot even when it's empty, so the clawback comes off the Qualifying Points
  await tx.insert(pointsMovementLot).values({ movementId: movement!.id, lotId: lot.id, points: -taken });
  const qualifying = await qualifyingAt(tx, me.id, now);
  await tx.update(customer).set({ qualifyingPoints12m: qualifying }).where(eq(customer.id, me.id));
  await a.record(
    {
      action: "points.clawback",
      approverLoginId: a.actorId,
      targetType: "points_movement",
      targetId: movement!.id,
      before: { balance: me.pointsBalance, lotRemaining: lot.remaining },
      after: { balance, points, fromLot: taken, debt: shortfall, lotId: lot.id, refundRequestId: r.id },
      reason: r.reason,
    },
    tx,
  );
  return points;
}

// each Lot the sale's Spend drew from comes back as a new Lot with its Company and expiry, unless that has passed
async function returnSpentPoints(tx: Writer, a: Approving) {
  const { request: r, now } = a;
  const drawn = await tx
    .select({ lot: pointsLot, points: pointsMovementLot.points })
    .from(pointsMovement)
    .innerJoin(pointsMovementLot, eq(pointsMovementLot.movementId, pointsMovement.id))
    .innerJoin(pointsLot, eq(pointsLot.id, pointsMovementLot.lotId))
    .where(
      and(
        eq(pointsMovement.type, "spend"),
        r.jobId
          ? and(eq(pointsMovement.linkedType, "job"), eq(pointsMovement.linkedId, r.jobId))
          : and(eq(pointsMovement.linkedType, "car_sale"), eq(pointsMovement.linkedId, r.carSaleId!)),
      ),
    )
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id));
  let returned = 0;
  for (const { lot, points } of drawn) {
    if (lot.expiresAt < liveFrom(now) || points >= 0) continue;
    const credit = await creditLot(tx, {
      me: await lockCustomer(tx, a.customerId),
      lot: {
        companyId: lot.companyId,
        category: "refund_return",
        amount: -points,
        earnedAt: now,
        availableAt: now,
        expiresAt: lot.expiresAt,
        qualifying: false,
        originLotId: lot.id,
      },
      spendable: true,
      movement: {
        type: "return",
        category: "refund_return",
        branchId: a.branchId,
        actorLoginId: r.raisedByLoginId,
        approverLoginId: a.actorId,
        reason: r.reason,
        linkedType: "refund_request",
        linkedId: r.id,
        at: now,
      },
      key: `refund_return:${r.id}:${lot.id}`,
      audit: a.audit,
      clientIp: a.clientIp,
    });
    returned -= points;
    await a.record(
      {
        action: "points.return",
        approverLoginId: a.actorId,
        targetType: "points_lot",
        targetId: credit.lot.id,
        after: {
          points: -points,
          originLotId: lot.id,
          expiresAt: lot.expiresAt.toISOString(),
          balance: credit.balance,
          refundRequestId: r.id,
        },
        reason: r.reason,
      },
      tx,
    );
  }
  return returned;
}

// a Voucher used on the Job or sale is usable again, if it hasn't expired since
async function restoreVoucher(tx: Writer, a: Approving) {
  const { request: r, now } = a;
  const [used] = await tx
    .select()
    .from(voucher)
    .where(
      and(
        eq(voucher.status, "used"),
        r.jobId ? eq(voucher.usedOnJobId, r.jobId) : eq(voucher.usedOnCarSaleId, r.carSaleId!),
      ),
    );
  if (!used || used.expiresAt <= now) return;
  await tx
    .update(voucher)
    .set({ status: "active", usedOnJobId: null, usedOnCarSaleId: null, usedValueSen: null })
    .where(eq(voucher.id, used.id));
  await a.record(
    {
      action: "voucher.restore",
      targetType: "voucher",
      targetId: used.id,
      before: { status: "used", usedValueSen: used.usedValueSen },
      after: { status: "active", expiresAt: used.expiresAt.toISOString(), refundRequestId: r.id },
      reason: r.reason,
    },
    tx,
  );
  // the public Listings need refreshing once this commits
  return { carTakenBack: !!r.carSaleId && r.isFull };
}

// the car goes back into Stock as a draft, and the welcome Voucher goes if it hasn't been used
async function takeCarBack(tx: Writer, a: Approving, carSaleId: string) {
  const [sale] = await tx.select().from(carSale).where(eq(carSale.id, carSaleId));
  const [car] = await tx.select().from(listing).where(eq(listing.id, sale!.listingId));
  const [transfer] = await tx
    .update(ownershipTransfer)
    .set({ status: "cancelled" })
    .where(and(eq(ownershipTransfer.carSaleId, carSaleId), eq(ownershipTransfer.status, "confirmed")))
    .returning();
  await tx.update(vehicle).set({ ownerCustomerId: null, isStock: true }).where(eq(vehicle.id, car!.vehicleId));
  await tx.update(listing).set({ status: "draft", published: false }).where(eq(listing.id, car!.id));
  await a.record(
    {
      action: "vehicle.transfer.reverse",
      targetType: "ownership_transfer",
      targetId: transfer?.id ?? null,
      before: { owner: sale!.buyerCustomerId, listingStatus: car!.status },
      after: { owner: null, listingStatus: "draft", vehicleId: car!.vehicleId, carSaleId },
      reason: a.request.reason,
    },
    tx,
  );

  const [welcome] = await tx
    .update(voucher)
    .set({ status: "cancelled" })
    .where(and(eq(voucher.issuedForCarSaleId, carSaleId), eq(voucher.status, "active")))
    .returning();
  if (!welcome) return;
  await a.record(
    {
      action: "voucher.cancel",
      targetType: "voucher",
      targetId: welcome.id,
      before: { status: "active" },
      after: { status: "cancelled", kind: welcome.kind, carSaleId },
      reason: a.request.reason,
    },
    tx,
  );
}

// the whole approval in the caller's transaction; the caller holds the Customer's row lock
export async function approveRefund(tx: Writer, a: Approving) {
  const { request: r, now } = a;
  const paidSen = await sendMoneyBack(tx, a);
  const clawed = await clawBack(tx, a, paidSen);
  // a partial refund gives back neither Points nor Vouchers
  const returned = r.isFull ? await returnSpentPoints(tx, a) : 0;
  if (r.isFull) await restoreVoucher(tx, a);
  if (r.carSaleId) {
    if (r.isFull) await takeCarBack(tx, a, r.carSaleId);
    await tx
      .update(carSale)
      .set({ status: r.isFull ? "refunded" : "partly_refunded" })
      .where(eq(carSale.id, r.carSaleId));
  }

  await tx
    .update(refundRequest)
    .set({ status: "approved", decidedByLoginId: a.actorId, decidedAt: now })
    .where(eq(refundRequest.id, r.id));
  await a.record(
    {
      action: "refund.approve",
      targetType: "refund_request",
      targetId: r.id,
      before: { status: "open" },
      after: {
        status: "approved",
        amountSen: r.amountSen,
        isFull: r.isFull,
        pointsClawedBack: clawed,
        pointsReturned: returned,
      },
      reason: r.reason,
    },
    tx,
  );
  // the public Listings need refreshing once this commits
  return { carTakenBack: !!r.carSaleId && r.isFull };
}
