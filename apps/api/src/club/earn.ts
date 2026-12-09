import { and, eq } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { dayAndTime } from "../bookings/confirmed.js";
import { lockCustomer } from "../customers.js";
import { customer, referral } from "../db/schema/index.js";
import type { Bill } from "../jobs/bill.js";
import type { Writer } from "../jobs/change.js";
import { tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";
import { numberSettings } from "../settings.js";
import { addMonths, DAY } from "../time.js";
import { creditLot } from "./ledger.js";
import { raiseTier, tierRules } from "./tiers.js";

export type EarnDeps = { outbox: Outbox; audit: AuditWriter };

type Earning = {
  customerId: string;
  companyId: string;
  category: "job_payment" | "car_purchase" | "referral_referrer" | "referral_new";
  points: number;
  now: Date;
  availableAt: Date;
  jobId?: string;
  carSaleId?: string;
  referralId?: string;
  // null for the showroom, which has no Branch
  branchId: string | null;
  actorLoginId: string | null;
  link: { type: string; id: string };
  key: string;
  message: { template: "pointsEarned" | "referralEarned" | "carPointsEarned"; code?: string; car?: string };
};

// a Pending Lot that repays any Points Debt first; Qualifying at once, so the Tier can go up straight away
async function earn(tx: Writer, deps: EarnDeps, e: Earning) {
  const me = await lockCustomer(tx, e.customerId);
  const { "expiry.months": months } = await numberSettings(tx, ["expiry.months"]);
  const credit = await creditLot(tx, {
    me,
    lot: {
      companyId: e.companyId,
      category: e.category,
      amount: e.points,
      earnedAt: e.now,
      availableAt: e.availableAt,
      expiresAt: addMonths(e.now, months),
      qualifying: true,
      jobId: e.jobId ?? null,
      carSaleId: e.carSaleId ?? null,
      referralId: e.referralId ?? null,
    },
    spendable: false,
    movement: {
      type: "earn",
      category: e.category,
      branchId: e.branchId,
      actorLoginId: e.actorLoginId,
      linkedType: e.link.type,
      linkedId: e.link.id,
      at: e.now,
    },
    key: e.key,
    audit: deps.audit,
  });
  await deps.audit.write(
    {
      action: "points.earn",
      actorLoginId: e.actorLoginId,
      branchId: e.branchId,
      customerId: e.customerId,
      targetType: "points_lot",
      targetId: credit.lot.id,
      after: {
        category: e.category,
        points: e.points,
        pending: credit.left,
        availableAt: e.availableAt.toISOString(),
        earned: credit.movementId,
      },
    },
    {},
    tx,
  );

  await tellCustomer(tx, deps.outbox, e.customerId, {
    event: "points.earned",
    template: e.message.template,
    values: {
      points: e.points.toLocaleString("en-US"),
      code: e.message.code ?? "",
      car: e.message.car ?? "",
      date: dayAndTime(e.availableAt),
    },
    params: {
      lotId: credit.lot.id,
      points: e.points,
      availableAt: e.availableAt.toISOString(),
      code: e.message.code ?? null,
    },
  });
  await raiseTier(tx, deps, {
    customerId: e.customerId,
    from: me.tier,
    qualifying: credit.qualifying,
    at: e.now,
    actorLoginId: e.actorLoginId,
  });
}

type CarBought = {
  customerId: string;
  companyId: string;
  carSaleId: string;
  points: number;
  car: string;
  now: Date;
  actorId: string;
};

// a car's Points are Pending for longer than a Job's, and never get the Tier multiplier
export async function earnOnCarSale(tx: Writer, deps: EarnDeps, sale: CarBought) {
  const { now, actorId } = sale;
  const { "lock.car_days": days } = await numberSettings(tx, ["lock.car_days"]);
  const availableAt = new Date(now.getTime() + days * DAY);
  if (sale.points > 0) {
    await earn(tx, deps, {
      customerId: sale.customerId,
      companyId: sale.companyId,
      category: "car_purchase",
      points: sale.points,
      now,
      availableAt,
      carSaleId: sale.carSaleId,
      branchId: null,
      actorLoginId: actorId,
      link: { type: "car_sale", id: sale.carSaleId },
      key: `car_sale:${sale.carSaleId}`,
      message: { template: "carPointsEarned", car: sale.car },
    });
  }
  return availableAt;
}

type Collecting = { bill: Bill; now: Date; actorId: string };

// money paid on the Job earns Points at the Customer's Tier; a first Job also pays out a waiting Referral
export async function earnOnCollect(tx: Writer, deps: EarnDeps, { bill, now, actorId }: Collecting) {
  const { job } = bill;
  const me = await lockCustomer(tx, job.customerId);
  const rule = (await tierRules(tx)).find((r) => r.tier === me.tier)!;
  const settings = await numberSettings(tx, ["lock.job_days", "referral.points", "earn.detailing_points_per_rm"]);
  const availableAt = new Date(now.getTime() + settings["lock.job_days"] * DAY);
  const paidSen = bill.depositPaidSen + bill.balancePaidSen;
  // in whole hundredths, so a multiplier like 1.25 stays exact
  const perRm = settings["earn.detailing_points_per_rm"];
  const points = Math.floor((paidSen * perRm * Math.round(rule.multiplier * 100)) / 10_000);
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
