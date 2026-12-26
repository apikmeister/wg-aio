import { and, asc, desc, eq, gte, inArray, lte, notInArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { CustomerProfile, Translated } from "@wg/contract";
import { can, holdsPermission } from "../auth/permissions.js";
import { pinApprovers } from "../auth/pin.js";
import type { Login as Actor } from "../auth/permissions.js";
import { branchRef } from "../club/branch-ref.js";
import { blackHeldUntil, heldPoints, recentMovements, tierHistory } from "../club/points-read.js";
import { qualifyingAt } from "../club/tiers.js";
import { counterTarget, shownStatus } from "../club/vouchers.js";
import { garageOf } from "../customers.js";
import type { Db } from "../db/client.js";
import { workOf } from "../jobs/work.js";
import {
  booking,
  branch,
  carSale,
  company,
  customer,
  job,
  login,
  payment,
  pointsLot,
  pointsMovement,
  pointsMovementLot,
  reward,
  vehicle,
  voucher,
} from "../db/schema/index.js";
import { addDays, mytAt, mytDay, mytIso } from "../time.js";
import type { CustomerRow } from "./merge.js";

type Reader = Pick<Db, "select" | "selectDistinctOn">;
type Profile = z.infer<typeof CustomerProfile>;

async function loginStatus(db: Reader, customerId: string): Promise<Profile["login"]> {
  const [row] = await db.select().from(login).where(eq(login.customerId, customerId));
  if (!row) return { status: "unclaimed", email: null, emailVerified: false };
  return { status: row.disabledAt ? "disabled" : "active", email: row.email, emailVerified: !!row.emailVerifiedAt };
}

// refund rows are stored positive and come off the total
const signed = sql`CASE WHEN ${payment.kind} = 'refund' THEN -${payment.amountSen} ELSE ${payment.amountSen} END`;
const paidSen = sql<number>`coalesce(sum(${signed}), 0)::float8`;
const succeeded = eq(payment.status, "succeeded");

// each Job's payments, with the Deposit on its Booking
async function paidOnJobs(db: Reader, jobs: { id: string; bookingId: string | null }[]) {
  const paid = new Map<string, number>();
  const bookingIds = jobs.flatMap((j) => j.bookingId ?? []);
  const rows = [
    ...(jobs.length
      ? await db
          .select({ of: payment.jobId, sen: paidSen })
          .from(payment)
          .where(
            and(
              succeeded,
              inArray(
                payment.jobId,
                jobs.map((j) => j.id),
              ),
            ),
          )
          .groupBy(payment.jobId)
      : []),
    ...(bookingIds.length
      ? await db
          .select({ of: payment.bookingId, sen: paidSen })
          .from(payment)
          .where(and(succeeded, inArray(payment.bookingId, bookingIds)))
          .groupBy(payment.bookingId)
      : []),
  ];
  for (const r of rows) paid.set(r.of!, r.sen);
  return (j: { id: string; bookingId: string | null }) =>
    (paid.get(j.id) ?? 0) + (j.bookingId ? (paid.get(j.bookingId) ?? 0) : 0);
}

// the same 12 months the Owner dashboard ranks Customers by
async function paid12m(db: Reader, customerId: string, now: Date): Promise<Profile["paid12m"]> {
  const [row] = await db
    .select({
      jobsSen: sql<number>`coalesce(sum(${signed}) FILTER (WHERE ${payment.carSaleId} IS NULL), 0)::float8`,
      carsSen: sql<number>`coalesce(sum(${signed}) FILTER (WHERE ${payment.carSaleId} IS NOT NULL), 0)::float8`,
    })
    .from(payment)
    .leftJoin(job, eq(job.id, payment.jobId))
    .leftJoin(booking, eq(booking.id, payment.bookingId))
    .leftJoin(carSale, eq(carSale.id, payment.carSaleId))
    .where(
      and(
        succeeded,
        sql`coalesce(${job.customerId}, ${booking.customerId}, ${carSale.buyerCustomerId}) = ${customerId}`,
        gte(payment.paidAt, mytAt(addDays(mytDay(now), -365))),
        lte(payment.paidAt, now),
      ),
    );
  return row!;
}

async function jobsOf(db: Reader, actor: Actor, customerId: string) {
  const start = sql<Date>`lower(${job.occupiedRange})`.mapWith((v: string) => new Date(v));
  const rows = await db
    .select({ job, start, branch, vehicle: { plate: vehicle.plate, make: vehicle.make, model: vehicle.model } })
    .from(job)
    .innerJoin(branch, eq(branch.id, job.branchId))
    .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
    .where(eq(job.customerId, customerId))
    .orderBy(desc(sql`lower(${job.occupiedRange})`), desc(job.id));
  const jobs = rows.map((r) => r.job);
  const [work, paid] = await Promise.all([workOf(db, [], jobs), paidOnJobs(db, jobs)]);
  return rows.map((r) => ({
    id: r.job.id,
    code: r.job.code,
    step: r.job.step,
    branch: branchRef(r.branch),
    vehicle: r.vehicle,
    start: mytIso(r.start),
    collectedAt: r.job.collectedAt ? mytIso(r.job.collectedAt) : null,
    services: work.job(r.job).services,
    workSen: work.job(r.job).totalSen,
    paidSen: paid(r.job),
    readOnly: !can(actor, "job.view", { branchId: r.job.branchId, customerId }).ok,
  }));
}

// today's count too, so a late arrival or this morning's no-show still shows
async function bookingsOf(db: Reader, actor: Actor, customerId: string, now: Date) {
  const start = sql<string>`lower(${booking.timeRange})`;
  const rows = await db
    .select({
      b: booking,
      start,
      end: sql<string>`upper(${booking.timeRange})`,
      branch,
      vehicle: { plate: vehicle.plate, make: vehicle.make, model: vehicle.model },
    })
    .from(booking)
    .innerJoin(branch, eq(branch.id, booking.branchId))
    .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
    .where(
      and(
        eq(booking.customerId, customerId),
        notInArray(booking.status, ["cancelled", "released"]),
        sql`${start} >= ${mytAt(mytDay(now)).toISOString()}::timestamptz`,
      ),
    )
    .orderBy(asc(start), asc(booking.id));
  return rows.map((r) => ({
    id: r.b.id,
    code: r.b.code,
    kind: r.b.kind,
    status: r.b.status,
    branch: branchRef(r.branch),
    vehicle: r.vehicle,
    start: mytIso(new Date(r.start)),
    end: mytIso(new Date(r.end)),
    readOnly: !can(actor, "checkin.perform", { branchId: r.b.branchId, customerId }).ok,
  }));
}

async function pointsOf(db: Reader, me: CustomerRow, now: Date): Promise<Profile["points"]> {
  const lots = await db
    .select({ lot: pointsLot, companyName: company.displayName })
    .from(pointsLot)
    .innerJoin(company, eq(company.id, pointsLot.companyId))
    .where(eq(pointsLot.customerId, me.id))
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id));
  const movements = await recentMovements(db, me.id);
  const taken = await db
    .select({ at: pointsMovement.at, availableAt: pointsLot.availableAt, points: pointsMovementLot.points })
    .from(pointsMovementLot)
    .innerJoin(pointsMovement, eq(pointsMovement.id, pointsMovementLot.movementId))
    .innerJoin(pointsLot, eq(pointsLot.id, pointsMovementLot.lotId))
    .where(eq(pointsLot.customerId, me.id));
  // what the Lots still waiting at that moment held
  const pendingAt = (at: Date) =>
    taken.filter((l) => l.at <= at && l.availableAt > at).reduce((sum, l) => sum + l.points, 0);
  return {
    balance: me.pointsBalance,
    pending: me.pointsPending,
    debt: Math.max(0, -me.pointsBalance),
    onHold: await heldPoints(db, me.id, now),
    lots: lots.map(({ lot: l, companyName }) => ({
      id: l.id,
      category: l.category,
      company: { id: l.companyId, name: companyName },
      amount: l.amount,
      remaining: l.remaining,
      status: l.status,
      earnedAt: mytIso(l.earnedAt),
      availableAt: mytIso(l.availableAt),
      expiresAt: mytIso(l.expiresAt),
      qualifying: l.qualifying,
      originLotId: l.originLotId,
    })),
    movements: movements.map(({ m, companyName }) => ({
      id: m.id,
      type: m.type,
      category: m.category,
      points: m.points,
      balanceAfter: m.balanceAfter,
      pendingAfter: pendingAt(m.at),
      at: mytIso(m.at),
      company: { id: m.companyId, name: companyName },
      reason: m.reason,
    })),
  };
}

async function tierOf(db: Reader, me: CustomerRow, now: Date): Promise<Profile["tier"]> {
  const history = await tierHistory(db, me.id);
  const heldUntil = blackHeldUntil(me, now);
  return {
    tier: me.tier,
    qualifying: await qualifyingAt(db, me.id, now),
    heldUntil: heldUntil && mytIso(heldUntil),
    history: history.map((h) => ({ fromTier: h.fromTier, toTier: h.toTier, reason: h.reason, at: mytIso(h.at) })),
  };
}

async function vouchersOf(db: Reader, customerId: string, now: Date) {
  const rows = await db
    .select({ v: voucher, name: reward.name, companyName: company.displayName })
    .from(voucher)
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .innerJoin(company, eq(company.id, voucher.companyId))
    .where(eq(voucher.customerId, customerId))
    .orderBy(asc(voucher.expiresAt), asc(voucher.id));
  return rows.map(({ v, name, companyName }) => ({
    id: v.id,
    kind: v.kind,
    status: shownStatus(v, now),
    name: name as z.infer<typeof Translated> | null,
    company: { id: v.companyId, name: companyName },
    expiresAt: mytIso(v.expiresAt),
  }));
}

// everything Front Desk, a Branch Manager or the Owner sees when they open a Customer
export async function customerProfile(db: Reader, actor: Actor, me: CustomerRow, now: Date): Promise<Profile> {
  const [kept] = me.mergedIntoId
    ? await db.select({ id: customer.id, name: customer.name }).from(customer).where(eq(customer.id, me.mergedIntoId))
    : [];
  const live = !me.mergedIntoId;
  const counter = counterTarget(actor, me.id);
  const cancelVoucher = live && can(actor, "voucher.cancel", counter).ok;
  return {
    id: me.id,
    name: me.name,
    phone: me.phone,
    messageLanguage: me.messageLanguage,
    mergedInto: kept ?? null,
    login: await loginStatus(db, me.id),
    garage: await garageOf(db, me.id),
    bookings: await bookingsOf(db, actor, me.id, now),
    paid12m: await paid12m(db, me.id, now),
    jobs: await jobsOf(db, actor, me.id),
    points: await pointsOf(db, me, now),
    tier: await tierOf(db, me, now),
    vouchers: await vouchersOf(db, me.id, now),
    approvers: cancelVoucher ? await pinApprovers(db, counter) : [],
    can: {
      adjust: live && holdsPermission(actor, "points.adjust"),
      merge: live && holdsPermission(actor, "customer.merge"),
      inviteBlack: live && holdsPermission(actor, "tier.inviteBlack"),
      cancelVoucher,
      qualifyingAdjustment: live && can(actor, "points.adjust.approve", { customerId: me.id }).ok,
    },
  };
}
