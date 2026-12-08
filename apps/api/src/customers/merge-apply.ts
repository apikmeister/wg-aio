import { and, asc, desc, eq, lt, ne, notExists } from "drizzle-orm";
import type { Login as Actor } from "../auth/permissions.js";
import { revokeSessions } from "../auth/sessions.js";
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
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { holdings, loginPlan, loginsOf, mergeBlockers, mergeMoves, openLotsOf } from "./merge.js";
import type { CustomerRow } from "./merge.js";

export type Merging = {
  survivorId: string;
  otherId: string;
  actor: Actor;
  now: Date;
  // sessions and Logins run on real time, never the Demo Clock
  realNow: Date;
  clientIp?: string | undefined;
};

// everything else of the other record's points at the record kept from now on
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

type Movement = Omit<typeof pointsMovement.$inferInsert, "type" | "branchId" | "actorLoginId" | "linkedType" | "at">;

// each open Lot is closed with Merge Out and made again on the record kept with Merge In, as it was
async function moveLots(tx: Writer, survivor: CustomerRow, other: CustomerRow, m: Merging) {
  const write = async (movement: Movement, lotId?: string) => {
    const [row] = await tx
      .insert(pointsMovement)
      .values({
        ...movement,
        type: "merge",
        branchId: m.actor.branchId,
        actorLoginId: m.actor.id,
        linkedType: "customer",
        at: m.now,
      })
      .returning({ id: pointsMovement.id });
    if (lotId) await tx.insert(pointsMovementLot).values({ movementId: row!.id, lotId, points: movement.points });
  };

  const lots = await tx
    .select()
    .from(pointsLot)
    .where(openLotsOf(other.id))
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id))
    .for("update");
  const balances = { other: other.pointsBalance, kept: survivor.pointsBalance, pending: 0 };
  for (const lot of lots) {
    const points = lot.remaining;
    // pending Points aren't in the balance yet
    if (lot.status === "pending") balances.pending += points;
    else {
      balances.other -= points;
      balances.kept += points;
    }
    await tx.update(pointsLot).set({ remaining: 0, status: "closed" }).where(eq(pointsLot.id, lot.id));
    await write(
      {
        customerId: other.id,
        category: "merge_out",
        points: -points,
        balanceAfter: balances.other,
        companyId: lot.companyId,
        linkedId: survivor.id,
        sourceKey: `merge_out:${lot.id}`,
      },
      lot.id,
    );
    const [made] = await tx
      .insert(pointsLot)
      .values({
        customerId: survivor.id,
        companyId: lot.companyId,
        category: "merge_in",
        amount: points,
        remaining: points,
        earnedAt: lot.earnedAt,
        availableAt: lot.availableAt,
        expiresAt: lot.expiresAt,
        qualifying: lot.qualifying,
        status: lot.status,
        jobId: lot.jobId,
        carSaleId: lot.carSaleId,
        referralId: lot.referralId,
        voucherId: lot.voucherId,
        originLotId: lot.id,
        expiryRemindedDays: lot.expiryRemindedDays,
        sourceKey: `lot:merge_in:${lot.id}`,
      })
      .returning({ id: pointsLot.id });
    await write(
      {
        customerId: survivor.id,
        category: "merge_in",
        points,
        balanceAfter: balances.kept,
        companyId: lot.companyId,
        linkedId: other.id,
        sourceKey: `merge_in:${lot.id}`,
      },
      made!.id,
    );
  }

  // Debt has no Lot, so it moves as a pair of movements of its own, under the Company it was taken for
  if (balances.other < 0) {
    const debt = -balances.other;
    const [last] = await tx
      .select({ companyId: pointsMovement.companyId })
      .from(pointsMovement)
      .where(and(eq(pointsMovement.customerId, other.id), lt(pointsMovement.points, 0)))
      .orderBy(desc(pointsMovement.at), desc(pointsMovement.id))
      .limit(1);
    balances.other = 0;
    balances.kept -= debt;
    const moving = { companyId: last!.companyId };
    await write({
      ...moving,
      customerId: other.id,
      category: "merge_out",
      points: debt,
      balanceAfter: 0,
      linkedId: survivor.id,
      sourceKey: `merge_out:debt:${other.id}`,
    });
    await write({
      ...moving,
      customerId: survivor.id,
      category: "merge_in",
      points: -debt,
      balanceAfter: balances.kept,
      linkedId: other.id,
      sourceKey: `merge_in:debt:${other.id}`,
    });
  }
  return balances;
}

// the kept record's Login stays; the other's is disabled, or moves over when it's the only one
async function mergeLogins(tx: Writer, deps: TierDeps, survivor: CustomerRow, other: CustomerRow, m: Merging) {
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
    // a Customer's Login carries its Customer's phone
    await tx.update(login).set({ customerId: survivor.id, phone: survivor.phone }).where(eq(login.id, theirs.id));
  }
  const count = await revokeSessions(tx, theirs.id, m.realNow);
  await deps.audit.write(
    {
      action: "auth.sessions_revoked",
      actorLoginId: m.actor.id,
      branchId: m.actor.branchId,
      customerId: survivor.id,
      targetType: "login",
      targetId: theirs.id,
      after: { count, reason: logins.kept ? "customer_merge_disabled" : "customer_merge_moved" },
    },
    { clientIp: m.clientIp },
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

  const moved = await mergeMoves(tx, survivor, other);
  const before = { survivor: await holdings(tx, survivor), other: await holdings(tx, other) };

  await repoint(tx, other.id, survivor.id);
  await tx.update(customer).set({ mergedIntoId: survivor.id }).where(eq(customer.id, other.id));
  const balances = await moveLots(tx, survivor, other, m);
  await tx
    .update(customer)
    .set({
      pointsBalance: balances.other,
      pointsPending: other.pointsPending - balances.pending,
      qualifyingPoints12m: await qualifyingAt(tx, other.id, m.now),
    })
    .where(eq(customer.id, other.id));
  // the other record now counts toward the kept one's Qualifying Points
  const qualifying = await qualifyingAt(tx, survivor.id, m.now);
  await tx
    .update(customer)
    .set({
      pointsBalance: balances.kept,
      pointsPending: survivor.pointsPending + balances.pending,
      qualifyingPoints12m: qualifying,
    })
    .where(eq(customer.id, survivor.id));
  await raiseTier(tx, deps, {
    customerId: survivor.id,
    from: survivor.tier,
    qualifying,
    at: m.now,
    actorLoginId: m.actor.id,
    reason: "merge",
  });
  await mergeLogins(tx, deps, survivor, other, m);

  const reread = async (id: string) => (await tx.select().from(customer).where(eq(customer.id, id)))[0]!;
  const after = {
    survivor: await holdings(tx, await reread(survivor.id)),
    other: await holdings(tx, await reread(other.id)),
  };
  await deps.audit.write(
    {
      action: "customer.merge",
      actorLoginId: m.actor.id,
      branchId: m.actor.branchId,
      customerId: survivor.id,
      targetType: "customer",
      targetId: other.id,
      before,
      after,
    },
    { clientIp: m.clientIp },
    tx,
  );
  return moved;
}
