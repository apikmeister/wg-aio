import { and, eq, gte, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { customer, pointsLot, pointsMovement, pointsMovementLot } from "../db/schema/index.js";
import { freeLots } from "../jobs/bill.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { qualifyingAt } from "./tiers.js";

export type Taken = { lotId: string; points: number };

// nothing is spendable while in Points Debt, and never what's on hold
export async function spendablePoints(
  db: Pick<Writer, "select">,
  c: Pick<typeof customer.$inferSelect, "id" | "pointsBalance">,
  now: Date,
) {
  const debt = Math.max(0, -c.pointsBalance);
  const spendable = debt ? 0 : (await freeLots(db, c.id, now)).reduce((sum, l) => sum + l.free, 0);
  return { spendable, debt };
}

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

type Repayment = Pick<
  typeof pointsMovement.$inferInsert,
  "customerId" | "branchId" | "actorLoginId" | "linkedType" | "linkedId" | "at"
>;

// pays Points Debt out of spendable Lots, soonest expiry first, as far as they go; the balance already counts the Debt
export async function repayFromLots(tx: Writer, r: Repayment & { debt: number; balance: number; key: string }) {
  const { debt, balance, key, ...movement } = r;
  let wanted = debt;
  for (const lot of await freeLots(tx, r.customerId, r.at)) {
    if (wanted === 0) break;
    const take = Math.min(lot.free, wanted);
    wanted -= take;
    await drawFromLots(tx, [{ lotId: lot.id, points: take }]);
    const [owner] = await tx.select({ companyId: pointsLot.companyId }).from(pointsLot).where(eq(pointsLot.id, lot.id));
    const [m] = await tx
      .insert(pointsMovement)
      .values({
        ...movement,
        type: "debt_repayment",
        category: "debt_repayment",
        points: -take,
        balanceAfter: balance,
        companyId: owner!.companyId,
        sourceKey: `debt_repayment:${key}:${lot.id}`,
      })
      .returning({ id: pointsMovement.id });
    await tx.insert(pointsMovementLot).values({ movementId: m!.id, lotId: lot.id, points: -take });
  }
  return debt - wanted;
}

type Spend = Pick<
  typeof pointsMovement.$inferInsert,
  "customerId" | "category" | "companyId" | "branchId" | "actorLoginId" | "linkedType" | "linkedId" | "at" | "sourceKey"
>;

// takes the given Lots down and writes the Spend; the caller holds the Customer's row lock and audits it
export async function spendFromLots(tx: Writer, spend: Spend, taken: Taken[]) {
  const points = taken.reduce((sum, t) => sum + t.points, 0);
  await drawFromLots(tx, taken);
  const [me] = await tx
    .update(customer)
    .set({ pointsBalance: sql`${customer.pointsBalance} - ${points}` })
    .where(eq(customer.id, spend.customerId))
    .returning({ balance: customer.pointsBalance });
  const [movement] = await tx
    .insert(pointsMovement)
    .values({ ...spend, type: "spend", points: -points, balanceAfter: me!.balance })
    .returning({ id: pointsMovement.id });
  await tx
    .insert(pointsMovementLot)
    .values(taken.map((t) => ({ movementId: movement!.id, lotId: t.lotId, points: -t.points })));
  return { movementId: movement!.id, points, balanceAfter: me!.balance };
}

type LotFields = Pick<
  typeof pointsLot.$inferInsert,
  | "companyId"
  | "category"
  | "amount"
  | "earnedAt"
  | "availableAt"
  | "expiresAt"
  | "qualifying"
  | "jobId"
  | "carSaleId"
  | "referralId"
  | "voucherId"
  | "originLotId"
  | "expiryRemindedDays"
>;
type CreditType = "earn" | "adjust" | "return" | "merge";
type MovementFields = Pick<
  typeof pointsMovement.$inferInsert,
  "category" | "branchId" | "actorLoginId" | "approverLoginId" | "reason" | "linkedType" | "linkedId" | "at"
>;

export type Credit = {
  // the Customer row, already locked by the caller
  me: typeof customer.$inferSelect;
  lot: LotFields;
  // a pending Lot only becomes spendable later
  spendable: boolean;
  movement: MovementFields & { type: CreditType };
  // source keys are lot:<key>, <type>:<key> and debt_repayment:<key>, so a retry is a no-op
  key: string;
  audit: AuditWriter;
  clientIp?: string | undefined;
};

// a new Lot, its movement, and any Points Debt paid off out of it first; each movement keeps its own running balance
export async function creditLot(tx: Writer, c: Credit) {
  const { me, lot, movement } = c;
  const repaid = Math.min(lot.amount, Math.max(0, -me.pointsBalance));
  const left = lot.amount - repaid;
  const [row] = await tx
    .insert(pointsLot)
    .values({
      ...lot,
      customerId: me.id,
      remaining: left,
      status: left === 0 ? "closed" : c.spendable ? "available" : "pending",
      sourceKey: `lot:${c.key}`,
    })
    .returning({ id: pointsLot.id, expiresAt: pointsLot.expiresAt });

  const write = async (type: CreditType | "debt_repayment", points: number, balanceAfter: number) => {
    const [m] = await tx
      .insert(pointsMovement)
      .values({
        ...movement,
        type,
        category: type === "debt_repayment" ? "debt_repayment" : movement.category,
        customerId: me.id,
        points,
        balanceAfter,
        companyId: lot.companyId,
        sourceKey: `${type}:${c.key}`,
      })
      .returning({ id: pointsMovement.id });
    await tx.insert(pointsMovementLot).values({ movementId: m!.id, lotId: row!.id, points });
    return m!.id;
  };

  // pending Points aren't in the balance until they're spendable; paying Debt from spendable Points leaves it as it is
  const credited = me.pointsBalance + (c.spendable ? lot.amount : 0);
  const balance = c.spendable ? credited : credited + repaid;
  const movementId = await write(movement.type, lot.amount, credited);
  if (repaid) {
    const repaidId = await write("debt_repayment", -repaid, balance);
    await c.audit.write(
      {
        action: "points.debt_repay",
        actorLoginId: movement.actorLoginId ?? null,
        approverLoginId: movement.approverLoginId ?? null,
        branchId: movement.branchId ?? null,
        customerId: me.id,
        targetType: "points_movement",
        targetId: repaidId,
        before: { balance: me.pointsBalance },
        after: { balance, repaid },
      },
      { clientIp: c.clientIp },
      tx,
    );
  }

  const qualifying = await qualifyingAt(tx, me.id, movement.at);
  await tx
    .update(customer)
    .set({
      pointsBalance: balance,
      pointsPending: sql`${customer.pointsPending} + ${c.spendable ? 0 : left}`,
      qualifyingPoints12m: qualifying,
    })
    .where(eq(customer.id, me.id));
  return { lot: row!, movementId, balance, left, qualifying };
}
