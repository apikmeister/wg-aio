import { and, eq, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { customer, pointsLot, pointsMovement, pointsMovementLot, referral } from "../db/schema/index.js";
import { dayAndTime } from "../bookings/confirmed.js";
import type { Bill } from "../jobs/bill.js";
import type { Writer } from "../jobs/change.js";
import type { Outbox } from "../messages/outbox.js";
import { numberSettings } from "../settings.js";
import { addMonths, DAY } from "../time.js";
import { tellCustomer } from "./messages.js";
import { changeTier, qualifiedTier, qualifyingAt, tierRank, tierRules } from "./tiers.js";

export type EarnDeps = { outbox: Outbox; audit: AuditWriter };

type Earning = {
  customerId: string;
  companyId: string;
  category: "job_payment" | "referral_referrer" | "referral_new";
  points: number;
  now: Date;
  availableAt: Date;
  jobId?: string;
  referralId?: string;
  branchId: string;
  actorLoginId: string | null;
  link: { type: string; id: string };
  key: string;
  message: { template: "pointsEarned" | "referralEarned"; code?: string };
};

const lockCustomer = async (tx: Writer, id: string) =>
  (await tx.select().from(customer).where(eq(customer.id, id)).for("update"))[0]!;

// a Pending Lot that repays any Points Debt first; Qualifying at once, so the Tier can go up straight away
async function earn(tx: Writer, deps: EarnDeps, e: Earning) {
  const me = await lockCustomer(tx, e.customerId);
  const { "expiry.months": months } = await numberSettings(tx, ["expiry.months"]);
  const repaid = Math.min(e.points, Math.max(0, -me.pointsBalance));
  const left = e.points - repaid;
  const [lot] = await tx
    .insert(pointsLot)
    .values({
      customerId: e.customerId,
      companyId: e.companyId,
      category: e.category,
      amount: e.points,
      remaining: left,
      earnedAt: e.now,
      availableAt: e.availableAt,
      expiresAt: addMonths(e.now, months),
      qualifying: true,
      status: left > 0 ? "pending" : "closed",
      jobId: e.jobId ?? null,
      referralId: e.referralId ?? null,
      sourceKey: `lot:${e.key}`,
    })
    .returning();
  const movement = async (
    type: "earn" | "debt_repayment",
    category: typeof pointsMovement.$inferInsert.category,
    points: number,
    balanceAfter: number,
  ) => {
    const [row] = await tx
      .insert(pointsMovement)
      .values({
        customerId: e.customerId,
        type,
        category,
        points,
        balanceAfter,
        companyId: e.companyId,
        branchId: e.branchId,
        actorLoginId: e.actorLoginId,
        linkedType: e.link.type,
        linkedId: e.link.id,
        at: e.now,
        sourceKey: `${type}:${e.key}`,
      })
      .returning({ id: pointsMovement.id });
    await tx.insert(pointsMovementLot).values({ movementId: row!.id, lotId: lot!.id, points });
    return row!.id;
  };
  const earned = await movement("earn", e.category, e.points, me.pointsBalance);
  const repaidId = repaid
    ? await movement("debt_repayment", "debt_repayment", -repaid, me.pointsBalance + repaid)
    : null;

  const qualifying = await qualifyingAt(tx, e.customerId, e.now);
  await tx
    .update(customer)
    .set({
      pointsBalance: sql`${customer.pointsBalance} + ${repaid}`,
      pointsPending: sql`${customer.pointsPending} + ${left}`,
      qualifyingPoints12m: qualifying,
    })
    .where(eq(customer.id, e.customerId));
  const audit = (entry: Parameters<AuditWriter["write"]>[0]) =>
    deps.audit.write(
      { actorLoginId: e.actorLoginId, branchId: e.branchId, customerId: e.customerId, ...entry },
      {},
      tx,
    );
  await audit({
    action: "points.earn",
    targetType: "points_lot",
    targetId: lot!.id,
    after: { category: e.category, points: e.points, pending: left, availableAt: e.availableAt.toISOString(), earned },
  });
  if (repaidId) {
    await audit({
      action: "points.debt_repay",
      targetType: "points_movement",
      targetId: repaidId,
      before: { balance: me.pointsBalance },
      after: { balance: me.pointsBalance + repaid, repaid },
    });
  }

  await tellCustomer(tx, deps.outbox, e.customerId, {
    event: "points.earned",
    template: e.message.template,
    values: { points: e.points.toLocaleString("en-US"), code: e.message.code ?? "", date: dayAndTime(e.availableAt) },
    params: {
      lotId: lot!.id,
      points: e.points,
      availableAt: e.availableAt.toISOString(),
      code: e.message.code ?? null,
    },
  });

  const reached = qualifiedTier(await tierRules(tx), qualifying);
  if (tierRank(reached) > tierRank(me.tier)) {
    await changeTier(tx, deps, {
      customerId: e.customerId,
      from: me.tier,
      to: reached,
      reason: "qualifying_up",
      at: e.now,
      actorLoginId: e.actorLoginId,
    });
  }
}

type Collecting = { bill: Bill; now: Date; actorId: string };

// money paid on the Job earns Points at the Customer's Tier; a first Job also pays out a waiting Referral
export async function earnOnCollect(tx: Writer, deps: EarnDeps, { bill, now, actorId }: Collecting) {
  const { job } = bill;
  const me = await lockCustomer(tx, job.customerId);
  const rule = (await tierRules(tx)).find((r) => r.tier === me.tier)!;
  const settings = await numberSettings(tx, ["lock.job_days", "referral.points"]);
  const availableAt = new Date(now.getTime() + settings["lock.job_days"] * DAY);
  const paidSen = bill.depositPaidSen + bill.balancePaidSen;
  // whole hundredths keep 1.25 exact: 89,750 sen × 125 ÷ 10,000 = 1,121.875
  const points = Math.floor((paidSen * Math.round(rule.multiplier * 100)) / 10_000);
  const common = { companyId: bill.companyId, now, availableAt, branchId: job.branchId, actorLoginId: actorId };
  if (points > 0) {
    await earn(tx, deps, {
      ...common,
      customerId: job.customerId,
      category: "job_payment",
      points,
      jobId: job.id,
      link: { type: "job", id: job.id },
      key: `job:${job.id}`,
      message: { template: "pointsEarned", code: job.code },
    });
  }
  if (me.firstJobCollectedAt) return;

  await tx.update(customer).set({ firstJobCollectedAt: now }).where(eq(customer.id, job.customerId));
  const [waiting] = await tx
    .update(referral)
    .set({ status: "rewarded" })
    .where(and(eq(referral.newCustomerId, job.customerId), eq(referral.status, "waiting_first_job")))
    .returning();
  if (!waiting) return;
  const reward = settings["referral.points"];
  const side = (customerId: string, category: "referral_new" | "referral_referrer") =>
    earn(tx, deps, {
      ...common,
      customerId,
      category,
      points: reward,
      referralId: waiting.id,
      link: { type: "referral", id: waiting.id },
      key: `${category}:${waiting.id}`,
      message: { template: "referralEarned" },
    });
  await side(job.customerId, "referral_new");
  await side(waiting.referrerCustomerId, "referral_referrer");
}
