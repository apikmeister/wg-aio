import type { Translated } from "@wg/contract";
import { and, asc, desc, eq, gt, inArray, lte, ne, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { lotLive } from "../club/schedule.js";
import type { Db } from "../db/client.js";
import {
  agreedWork,
  agreedWorkLine,
  branch,
  customer,
  job,
  onlineCheckout,
  payment,
  pointsHold,
  pointsHoldLot,
  pointsLot,
  pointsMovement,
  quotationLine,
  reward,
  service,
  voucher,
} from "../db/schema/index.js";
import { POINTS_MIN, POINTS_RULE, POINTS_STEP, SEN_PER_POINT } from "../points.js";
import { discountPctFor, tierDiscountSen } from "../tier-discount.js";

type Reader = Pick<Db, "select">;
type JobRow = typeof job.$inferSelect;
type Tier = (typeof customer.$inferSelect)["tier"];
type Name = z.infer<typeof Translated>;
type Covers = { valueSen: number } | { serviceId: string };

export type BillLine = {
  serviceId: string | null;
  quotationLineId: string | null;
  name: Name | null;
  customDescription: string | null;
  priceSen: number;
  tierDiscountable: boolean;
};

export type BillVoucher = {
  id: string;
  kind: (typeof voucher.$inferSelect)["kind"];
  name: Name | null;
  covers: Covers;
  expiresAt: Date;
  valueSen: number;
};

export type Bill = {
  job: JobRow;
  // the Branch's Company: it takes the money, and the Points are spent there
  companyId: string;
  lines: BillLine[];
  subtotalSen: number;
  tier: Tier;
  tierDiscountPct: number;
  tierDiscountSen: number;
  afterDiscountSen: number;
  vouchers: BillVoucher[];
  voucherUsed: { id: string; valueSen: number } | null;
  spendablePoints: number;
  pointsDebt: boolean;
  pointsSpent: number;
  depositPaidSen: number;
  balancePaidSen: number;
};

export const coveredSen = (bill: Bill) =>
  bill.depositPaidSen + bill.balancePaidSen + bill.pointsSpent * SEN_PER_POINT + (bill.voucherUsed?.valueSen ?? 0);

export const leftBeforePoints = (bill: Bill, voucherSen = 0) =>
  Math.max(0, bill.afterDiscountSen - coveredSen(bill) - voucherSen);

// what the Points may cover: never more than is left to pay, and never while in Points Debt
export function maxPoints(bill: Bill, voucherSen = 0) {
  if (bill.pointsDebt) return 0;
  const most = Math.min(bill.spendablePoints, Math.floor(leftBeforePoints(bill, voucherSen) / SEN_PER_POINT));
  const stepped = most - (most % POINTS_STEP);
  return stepped >= POINTS_MIN ? stepped : 0;
}

export const amountDue = (bill: Bill, voucherSen = 0, points = 0) =>
  leftBeforePoints(bill, voucherSen) - points * SEN_PER_POINT;

// a value Voucher takes its value; a Service Voucher takes that line as discounted, both capped at what's left
function voucherValue(covers: Covers, lines: BillLine[], pct: number, leftSen: number) {
  if ("valueSen" in covers) return Math.min(covers.valueSen, leftSen);
  const line = lines.find((l) => l.serviceId === covers.serviceId);
  if (!line) return undefined;
  const priced = line.priceSen - (line.tierDiscountable ? tierDiscountSen(line.priceSen, pct) : 0);
  return Math.min(priced, leftSen);
}

const parseCovers = (raw: unknown): Covers | undefined => {
  const value = raw as Partial<{ valueSen: unknown; serviceId: unknown }> | null;
  if (typeof value?.valueSen === "number") return { valueSen: value.valueSen };
  if (typeof value?.serviceId === "string") return { serviceId: value.serviceId };
  return undefined;
};

// Points held now, by Lot; a hold that ran out is as good as released
function activeHolds(now: Date, exceptJobId?: string) {
  const own = exceptJobId
    ? sql`AND ${pointsHold.id} NOT IN (SELECT ${onlineCheckout.pointsHoldId} FROM ${onlineCheckout}
        WHERE ${onlineCheckout.jobId} = ${exceptJobId} AND ${onlineCheckout.status} = 'open'
        AND ${onlineCheckout.pointsHoldId} IS NOT NULL)`
    : sql``;
  return sql`(SELECT ${pointsHoldLot.lotId} AS lot_id, sum(${pointsHoldLot.points})::int AS points
    FROM ${pointsHoldLot} JOIN ${pointsHold} ON ${pointsHold.id} = ${pointsHoldLot.holdId}
    WHERE ${pointsHold.status} = 'held' AND ${pointsHold.expiresAt} > ${now.toISOString()}::timestamptz ${own}
    GROUP BY ${pointsHoldLot.lotId})`;
}

// the Customer's spendable Lots, soonest expiry first, with what isn't on hold
export async function freeLots(db: Reader, customerId: string, now: Date, exceptJobId?: string) {
  const held = sql`coalesce((SELECT h.points FROM ${activeHolds(now, exceptJobId)} h WHERE h.lot_id = ${pointsLot.id}), 0)`;
  const rows = await db
    .select({ id: pointsLot.id, free: sql<number>`(${pointsLot.remaining} - ${held})::int` })
    .from(pointsLot)
    .where(
      and(
        eq(pointsLot.customerId, customerId),
        eq(pointsLot.status, "available"),
        lte(pointsLot.availableAt, now),
        lotLive(now),
        gt(pointsLot.remaining, 0),
      ),
    )
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id));
  return rows.filter((r) => r.free > 0);
}

export const sumSen = (rows: { amountSen: number }[]) => rows.reduce((total, r) => total + r.amountSen, 0);

// the payments that match, newest first with any Deposit last, and the refunds made against them
export async function paidOn(db: Reader, where: ReturnType<typeof and>) {
  const paid = await db
    .select()
    .from(payment)
    .where(and(where, eq(payment.status, "succeeded")))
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
  return { paid, refunds, paidSen: sumSen(paid), refundedSen: sumSen(refunds) };
}

const keptOn = async (db: Reader, where: ReturnType<typeof and>) => {
  const { paidSen, refundedSen } = await paidOn(db, where);
  return paidSen - refundedSen;
};

// price, Tier discount on catalogue lines, one Voucher, Points, then the Deposit
export async function loadBill(db: Reader, row: JobRow, now: Date): Promise<Bill> {
  const [agreed] = await db
    .select({ id: agreedWork.id })
    .from(agreedWork)
    .where(and(eq(agreedWork.jobId, row.id), eq(agreedWork.status, "agreed")))
    .orderBy(desc(agreedWork.version))
    .limit(1);
  const lineRows = agreed
    ? await db
        .select({ line: agreedWorkLine, serviceName: service.name, quotationName: quotationLine.description })
        .from(agreedWorkLine)
        .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
        .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
        .where(eq(agreedWorkLine.agreedWorkId, agreed.id))
        .orderBy(asc(agreedWorkLine.id))
    : [];
  const lines: BillLine[] = lineRows.map(({ line, serviceName, quotationName }) => ({
    serviceId: line.serviceId,
    quotationLineId: line.quotationLineId,
    name: (serviceName ?? quotationName ?? null) as Name | null,
    customDescription: line.customDescription,
    priceSen: line.priceSen,
    tierDiscountable: line.tierDiscountable,
  }));

  const [owner] = await db
    .select({ tier: customer.tier, balance: customer.pointsBalance, companyId: branch.companyId })
    .from(customer)
    .innerJoin(branch, eq(branch.id, row.branchId))
    .where(eq(customer.id, row.customerId));
  const { tier, balance, companyId } = owner!;
  // once paying has started the Job keeps its discount, whatever the Tier does
  const pct = row.tierDiscountPct ?? (await discountPctFor(db, tier));

  const subtotalSen = lines.reduce((sum, l) => sum + l.priceSen, 0);
  const discountSen = tierDiscountSen(
    lines.filter((l) => l.tierDiscountable).reduce((sum, l) => sum + l.priceSen, 0),
    pct,
  );
  const afterDiscountSen = subtotalSen - discountSen;

  const depositPaidSen = row.bookingId
    ? await keptOn(db, and(eq(payment.bookingId, row.bookingId), eq(payment.kind, "deposit")))
    : 0;
  const balancePaidSen = await keptOn(db, and(eq(payment.jobId, row.id), eq(payment.kind, "balance")));
  const [spent] = await db
    .select({ points: sql<number>`coalesce(sum(-${pointsMovement.points}), 0)::int` })
    .from(pointsMovement)
    .where(
      and(eq(pointsMovement.type, "spend"), eq(pointsMovement.linkedType, "job"), eq(pointsMovement.linkedId, row.id)),
    );
  const paidSen = depositPaidSen + balancePaidSen + spent!.points * SEN_PER_POINT;

  const vouchers = await db
    .select({ voucher, name: reward.name })
    .from(voucher)
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .where(
      and(
        eq(voucher.customerId, row.customerId),
        // only the one used here and the ones that could still be
        or(
          eq(voucher.usedOnJobId, row.id),
          and(eq(voucher.status, "active"), gt(voucher.expiresAt, now), eq(voucher.companyId, companyId)),
        ),
      ),
    )
    .orderBy(asc(voucher.expiresAt), asc(voucher.id));
  const used = vouchers.find((v) => v.voucher.usedOnJobId === row.id);
  const usedCovers = used && parseCovers(used.voucher.covers);
  // older Vouchers didn't keep their value, so theirs is worked out as before
  const voucherUsed = used
    ? {
        id: used.voucher.id,
        valueSen:
          used.voucher.usedValueSen ??
          (usedCovers && voucherValue(usedCovers, lines, pct, afterDiscountSen - paidSen)) ??
          0,
      }
    : null;

  // a Voucher on another Job's open checkout is taken until that checkout ends
  const taken = await db
    .select({ voucherId: onlineCheckout.voucherId })
    .from(onlineCheckout)
    .where(and(eq(onlineCheckout.status, "open"), gt(onlineCheckout.expiresAt, now), ne(onlineCheckout.jobId, row.id)));
  const usable: BillVoucher[] = [];
  if (!voucherUsed) {
    const left = Math.max(0, afterDiscountSen - paidSen);
    for (const { voucher: v, name } of vouchers) {
      const covers = parseCovers(v.covers);
      if (v.status !== "active" || v.expiresAt <= now || v.companyId !== companyId || !covers) continue;
      if (taken.some((t) => t.voucherId === v.id)) continue;
      const valueSen = voucherValue(covers, lines, pct, left);
      if (valueSen === undefined) continue;
      usable.push({ id: v.id, kind: v.kind, name: name as Name | null, covers, expiresAt: v.expiresAt, valueSen });
    }
  }

  // this Job's own open checkout is replaced by the next one, so its hold still counts as spendable here
  const lots = await freeLots(db, row.customerId, now, row.id);
  return {
    job: row,
    companyId,
    lines,
    subtotalSen,
    tier,
    tierDiscountPct: pct,
    tierDiscountSen: discountSen,
    afterDiscountSen,
    vouchers: usable,
    voucherUsed,
    spendablePoints: lots.reduce((sum, l) => sum + l.free, 0),
    pointsDebt: balance < 0,
    pointsSpent: spent!.points,
    depositPaidSen,
    balancePaidSen,
  };
}

type Chosen = {
  voucher: { id: string; valueSen: number } | null;
  points: number;
  pointsValueSen: number;
  amountDueSen: number;
};

export function billView(bill: Bill, chosen?: Chosen) {
  return {
    jobId: bill.job.id,
    jobCode: bill.job.code,
    lines: bill.lines,
    subtotalSen: bill.subtotalSen,
    tier: bill.tier,
    tierDiscountPct: bill.tierDiscountPct,
    tierDiscountSen: bill.tierDiscountSen,
    afterDiscountSen: bill.afterDiscountSen,
    vouchers: bill.vouchers.map((v) => ({
      id: v.id,
      kind: v.kind,
      name: v.name,
      covers: v.covers,
      expiresAt: v.expiresAt.toISOString(),
      valueSen: v.valueSen,
      maxPoints: maxPoints(bill, v.valueSen),
    })),
    voucherUsed: bill.voucherUsed,
    spendablePoints: bill.spendablePoints,
    pointsDebt: bill.pointsDebt,
    maxPoints: maxPoints(bill),
    pointsSpent: bill.pointsSpent,
    pointsSpentValueSen: bill.pointsSpent * SEN_PER_POINT,
    pointsRule: POINTS_RULE,
    depositPaidSen: bill.depositPaidSen,
    balancePaidSen: bill.balancePaidSen,
    amountDueSen: amountDue(bill),
    chosen: chosen ?? { voucher: null, points: 0, pointsValueSen: 0, amountDueSen: amountDue(bill) },
  };
}
