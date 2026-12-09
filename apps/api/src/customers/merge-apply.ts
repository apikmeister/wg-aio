import { and, asc, desc, eq, lt, ne, notExists } from "drizzle-orm";
import type { Login as Actor } from "../auth/permissions.js";
import { revokeSessions } from "../auth/sessions.js";
import { creditLot, repayFromLots } from "../club/ledger.js";
import { qualifyingAt, raiseTier } from "../club/tiers.js";
import type { TierDeps } from "../club/tiers.js";
import { lockCustomer } from "../customers.js";
import {
  adjustmentRequest,
  booking,
  carSale,
  customer,
  enquiry,
  job,
  login,
  notification,
  ownershipTransfer,
  pointsLot,
  pointsMovement,
  pointsMovementLot,
  quotationRequest,
  referral,
  vehicle,
  voucher,
  walkInEntry,
} from "../db/schema/index.js";
import { auditAs } from "../http/actor-audit.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { holdings, loginPlan, loginsOf, mergeBlockers, mergeMoves, openLotsOf } from "./merge.js";
import type { CustomerRow } from "./merge.js";

export type Merging = {
  survivorId: string;
  otherId: string;
  actor: Actor;
  now: Date;
  // sessions run on real time, never the Demo Clock
  realNow: Date;
  clientIp?: string | undefined;
};

type Step = { tx: Writer; deps: TierDeps; survivor: CustomerRow; other: CustomerRow; m: Merging; record: ActorAudit };

async function repoint(tx: Writer, from: string, to: string) {
  await tx.update(vehicle).set({ ownerCustomerId: to }).where(eq(vehicle.ownerCustomerId, from));
  await tx.update(booking).set({ customerId: to }).where(eq(booking.customerId, from));
  await tx.update(job).set({ customerId: to }).where(eq(job.customerId, from));
  await tx.update(quotationRequest).set({ customerId: to }).where(eq(quotationRequest.customerId, from));
  await tx.update(walkInEntry).set({ customerId: to }).where(eq(walkInEntry.customerId, from));
  await tx.update(voucher).set({ customerId: to }).where(eq(voucher.customerId, from));
  await tx.update(enquiry).set({ customerId: to }).where(eq(enquiry.customerId, from));
  await tx.update(notification).set({ customerId: to }).where(eq(notification.customerId, from));
  await tx.update(carSale).set({ buyerCustomerId: to }).where(eq(carSale.buyerCustomerId, from));
  await tx.update(ownershipTransfer).set({ fromCustomerId: to }).where(eq(ownershipTransfer.fromCustomerId, from));
  await tx.update(ownershipTransfer).set({ toCustomerId: to }).where(eq(ownershipTransfer.toCustomerId, from));
  await tx
    .update(adjustmentRequest)
    .set({ customerId: to })
    .where(and(eq(adjustmentRequest.customerId, from), eq(adjustmentRequest.status, "pending")));
  // nobody refers themselves, and each Customer has one referrer at most
  await tx
    .update(referral)
    .set({ referrerCustomerId: to })
    .where(and(eq(referral.referrerCustomerId, from), ne(referral.newCustomerId, to)));
  const kept = tx.select({ id: referral.id }).from(referral).where(eq(referral.newCustomerId, to));
  await tx
    .update(referral)
    .set({ newCustomerId: to })
    .where(and(eq(referral.newCustomerId, from), ne(referral.referrerCustomerId, to), notExists(kept)));
  await tx
    .update(customer)
    .set({ referredByCustomerId: to })
    .where(and(eq(customer.referredByCustomerId, from), ne(customer.id, to)));
}

const reread = async (tx: Writer, id: string) => (await tx.select().from(customer).where(eq(customer.id, id)))[0]!;

// one movement on the other record's side of the ledger
async function mergeOut(
  { tx, survivor, other, m }: Step,
  out: { points: number; balanceAfter: number; companyId: string; key: string; lotId?: string },
) {
  const [row] = await tx
    .insert(pointsMovement)
    .values({
      customerId: other.id,
      type: "merge",
      category: "merge_out",
      points: out.points,
      balanceAfter: out.balanceAfter,
      companyId: out.companyId,
      branchId: m.actor.branchId,
      actorLoginId: m.actor.id,
      linkedType: "customer",
      linkedId: survivor.id,
      at: m.now,
      sourceKey: `merge_out:${out.key}`,
    })
    .returning({ id: pointsMovement.id });
  if (out.lotId)
    await tx.insert(pointsMovementLot).values({ movementId: row!.id, lotId: out.lotId, points: out.points });
}

// each open Lot is closed on the other record and credited again to the kept one as it was
async function moveLots(step: Step) {
  const { tx, deps, survivor, other, m } = step;
  const lots = await tx
    .select()
    .from(pointsLot)
    .where(openLotsOf(other.id))
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id))
    .for("update");
  let balance = other.pointsBalance;
  let pending = 0;
  for (const lot of lots) {
    const points = lot.remaining;
    const spendable = lot.status !== "pending";
    if (spendable) balance -= points;
    else pending += points;
    await tx.update(pointsLot).set({ remaining: 0, status: "closed" }).where(eq(pointsLot.id, lot.id));
    await mergeOut(step, {
      points: -points,
      balanceAfter: balance,
      companyId: lot.companyId,
      key: lot.id,
      lotId: lot.id,
    });
    await creditLot(tx, {
      me: await reread(tx, survivor.id),
      lot: {
        companyId: lot.companyId,
        category: "merge_in",
        amount: points,
        earnedAt: lot.earnedAt,
        availableAt: lot.availableAt,
        expiresAt: lot.expiresAt,
        qualifying: lot.qualifying,
        jobId: lot.jobId,
        carSaleId: lot.carSaleId,
        referralId: lot.referralId,
        voucherId: lot.voucherId,
        originLotId: lot.id,
        expiryRemindedDays: lot.expiryRemindedDays,
      },
      spendable,
      movement: {
        type: "merge",
        category: "merge_in",
        branchId: m.actor.branchId,
        actorLoginId: m.actor.id,
        linkedType: "customer",
        linkedId: other.id,
        at: m.now,
      },
      key: `merge_in:${lot.id}`,
      audit: deps.audit,
      clientIp: m.clientIp,
    });
  }
  return { balance, pending };
}

// Debt has no Lot: it moves as a pair of movements, then the kept record's spendable Lots pay off what they can
async function moveDebt(step: Step, debt: number) {
  const { tx, survivor, other, m, record } = step;
  const [last] = await tx
    .select({ companyId: pointsMovement.companyId })
    .from(pointsMovement)
    .where(and(eq(pointsMovement.customerId, other.id), lt(pointsMovement.points, 0)))
    .orderBy(desc(pointsMovement.at), desc(pointsMovement.id))
    .limit(1);
  const companyId = last!.companyId;
  await mergeOut(step, { points: debt, balanceAfter: 0, companyId, key: `debt:${other.id}` });

  const before = (await reread(tx, survivor.id)).pointsBalance;
  const balance = before - debt;
  const fields = { branchId: m.actor.branchId, actorLoginId: m.actor.id, linkedType: "customer", at: m.now };
  await tx.insert(pointsMovement).values({
    ...fields,
    customerId: survivor.id,
    type: "merge",
    category: "merge_in",
    points: -debt,
    balanceAfter: balance,
    companyId,
    linkedId: other.id,
    sourceKey: `merge_in:debt:${other.id}`,
  });
  await tx.update(customer).set({ pointsBalance: balance }).where(eq(customer.id, survivor.id));
  const repaid = await repayFromLots(tx, {
    ...fields,
    customerId: survivor.id,
    linkedId: other.id,
    debt,
    balance,
    key: `merge:${other.id}`,
  });
  if (repaid) {
    await record(
      {
        action: "points.debt_repay",
        targetType: "customer",
        targetId: other.id,
        before: { balance: before },
        after: { balance, repaid },
      },
      tx,
    );
  }
}

// the kept record's Login stays; the other's is disabled, or moves over when it's the only one
async function mergeLogins({ tx, survivor, other, m, record }: Step) {
  const logins = await loginsOf(tx, survivor.id, other.id);
  const theirs = logins.other;
  if (!theirs) return;
  const { emailMoves } = loginPlan(logins);
  if (logins.kept) {
    await tx
      .update(login)
      .set({ disabledAt: m.realNow, ...(emailMoves ? { email: null, emailVerifiedAt: null } : {}) })
      .where(eq(login.id, theirs.id));
    if (emailMoves) {
      await tx
        .update(login)
        .set({ email: theirs.email, emailVerifiedAt: theirs.emailVerifiedAt })
        .where(eq(login.id, logins.kept.id));
    }
  } else {
    await tx.update(login).set({ customerId: survivor.id, phone: survivor.phone }).where(eq(login.id, theirs.id));
  }
  const count = await revokeSessions(tx, theirs.id, m.realNow);
  await record(
    {
      action: "auth.sessions_revoked",
      targetType: "login",
      targetId: theirs.id,
      after: { count, reason: logins.kept ? "customer_merge_disabled" : "customer_merge_moved" },
    },
    tx,
  );
}

// both rows locked in id order, so two merges of the same pair can't deadlock
export async function mergeInto(tx: Writer, deps: TierDeps, m: Merging) {
  const [first, second] = [m.survivorId, m.otherId].sort();
  const locked = [await lockCustomer(tx, first!), await lockCustomer(tx, second!)];
  const survivor = locked.find((r) => r.id === m.survivorId)!;
  const other = locked.find((r) => r.id === m.otherId)!;
  if ((await mergeBlockers(tx, survivor, other, m.now)).length) throw new Conflict("merge-blocked");
  const record = auditAs(
    deps.audit,
    m.actor.id,
    { branchId: m.actor.branchId, customerId: survivor.id },
    { clientIp: m.clientIp },
  );
  const step: Step = { tx, deps, survivor, other, m, record };

  const moved = await mergeMoves(tx, survivor, other);
  const before = { survivor: await holdings(tx, survivor), other: await holdings(tx, other) };

  await repoint(tx, other.id, survivor.id);
  await tx.update(customer).set({ mergedIntoId: survivor.id }).where(eq(customer.id, other.id));
  const left = await moveLots(step);
  if (left.balance < 0) await moveDebt(step, -left.balance);
  await tx
    .update(customer)
    .set({
      pointsBalance: Math.max(left.balance, 0),
      pointsPending: other.pointsPending - left.pending,
      qualifyingPoints12m: await qualifyingAt(tx, other.id, m.now),
    })
    .where(eq(customer.id, other.id));

  const qualifying = await qualifyingAt(tx, survivor.id, m.now);
  await tx.update(customer).set({ qualifyingPoints12m: qualifying }).where(eq(customer.id, survivor.id));
  await raiseTier(tx, deps, {
    customerId: survivor.id,
    from: survivor.tier,
    qualifying,
    at: m.now,
    actorLoginId: m.actor.id,
    reason: "merge",
  });
  await mergeLogins(step);

  const after = {
    survivor: await holdings(tx, await reread(tx, survivor.id)),
    other: await holdings(tx, await reread(tx, other.id)),
  };
  await record({ action: "customer.merge", targetType: "customer", targetId: other.id, before, after }, tx);
  return moved;
}
