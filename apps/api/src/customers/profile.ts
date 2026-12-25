import { and, asc, desc, eq, ne, notInArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";
import { HISTORY_PAGE } from "@wg/contract";
import type { CustomerProfile, Translated } from "@wg/contract";
import { can, holdsPermission } from "../auth/permissions.js";
import { pinApprovers } from "../auth/pin.js";
import type { Login as Actor } from "../auth/permissions.js";
import { branchRef } from "../club/branch-ref.js";
import { blackHeldUntil, heldPoints, recentMovements, tierHistory } from "../club/points-read.js";
import { qualifyingAt } from "../club/tiers.js";
import { counterTarget, notUsable, shownStatus, usableAt } from "../club/vouchers.js";
import { garageOf } from "../customers.js";
import type { Db } from "../db/client.js";
import { micros, olderThan, pageOf } from "../http/cursor.js";
import type { After } from "../http/cursor.js";
import {
  booking,
  branch,
  company,
  customer,
  job,
  login,
  pointsLot,
  reward,
  vehicle,
  voucher,
} from "../db/schema/index.js";
import { mytAt, mytDay, mytIso } from "../time.js";
import type { CustomerRow } from "./merge.js";

type Reader = Pick<Db, "select">;
type Profile = z.infer<typeof CustomerProfile>;

async function loginStatus(db: Reader, customerId: string): Promise<Profile["login"]> {
  const [row] = await db.select().from(login).where(eq(login.customerId, customerId));
  if (!row) return { status: "unclaimed", email: null, emailVerified: false };
  return { status: row.disabledAt ? "disabled" : "active", email: row.email, emailVerified: !!row.emailVerifiedAt };
}

// a page of every Branch's Jobs, latest first
export async function customerJobs(db: Reader, actor: Actor, customerId: string, after: After) {
  const startAt = sql<string>`lower(${job.occupiedRange})`;
  const start = sql<Date>`lower(${job.occupiedRange})`.mapWith((v: string) => new Date(v));
  const rows = await db
    .select({
      job,
      start,
      at: micros(startAt),
      branch,
      vehicle: { plate: vehicle.plate, make: vehicle.make, model: vehicle.model },
    })
    .from(job)
    .innerJoin(branch, eq(branch.id, job.branchId))
    .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
    .where(and(eq(job.customerId, customerId), olderThan(startAt, job.id, after)))
    .orderBy(desc(startAt), desc(job.id))
    .limit(HISTORY_PAGE + 1);
  const { page, nextCursor } = pageOf(rows, HISTORY_PAGE, (r) => [r.at, r.job.id]);
  return {
    jobs: page.map((r) => ({
      id: r.job.id,
      code: r.job.code,
      step: r.job.step,
      branch: branchRef(r.branch),
      vehicle: r.vehicle,
      start: mytIso(r.start),
      collectedAt: r.job.collectedAt ? mytIso(r.job.collectedAt) : null,
      readOnly: !can(actor, "job.view", { branchId: r.job.branchId, customerId }).ok,
    })),
    nextCursor,
  };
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
    .where(and(eq(pointsLot.customerId, me.id), ne(pointsLot.status, "closed")))
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id));
  const movements = await recentMovements(db, me.id);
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

const selectVouchers = (db: Reader, where: SQL | undefined) =>
  db
    .select({ v: voucher, at: micros(voucher.expiresAt), name: reward.name, companyName: company.displayName })
    .from(voucher)
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .innerJoin(company, eq(company.id, voucher.companyId))
    .where(where);

const voucherView =
  (now: Date) =>
  ({ v, name, companyName }: Awaited<ReturnType<typeof selectVouchers>>[number]) => ({
    id: v.id,
    kind: v.kind,
    status: shownStatus(v, now),
    name: name as z.infer<typeof Translated> | null,
    company: { id: v.companyId, name: companyName },
    expiresAt: mytIso(v.expiresAt),
  });

// used, expired and cancelled, latest expiry first, a page at a time
export async function pastVouchers(db: Reader, customerId: string, now: Date, after: After) {
  const rows = await selectVouchers(
    db,
    and(eq(voucher.customerId, customerId), notUsable(now), olderThan(voucher.expiresAt, voucher.id, after)),
  )
    .orderBy(desc(voucher.expiresAt), desc(voucher.id))
    .limit(HISTORY_PAGE + 1);
  const { page, nextCursor } = pageOf(rows, HISTORY_PAGE, (r) => [r.at, r.v.id]);
  return { vouchers: page.map(voucherView(now)), nextCursor };
}

async function vouchersOf(db: Reader, customerId: string, now: Date) {
  const open = await selectVouchers(db, and(eq(voucher.customerId, customerId), usableAt(now))).orderBy(
    asc(voucher.expiresAt),
    asc(voucher.id),
  );
  const past = await pastVouchers(db, customerId, now, undefined);
  return { vouchers: [...open.map(voucherView(now)), ...past.vouchers], pastVouchersNextCursor: past.nextCursor };
}

// everything Front Desk, a Branch Manager or the Owner sees when they open a Customer
export async function customerProfile(db: Reader, actor: Actor, me: CustomerRow, now: Date): Promise<Profile> {
  const [kept] = me.mergedIntoId
    ? await db.select({ id: customer.id, name: customer.name }).from(customer).where(eq(customer.id, me.mergedIntoId))
    : [];
  const live = !me.mergedIntoId;
  const counter = counterTarget(actor, me.id);
  const cancelVoucher = live && can(actor, "voucher.cancel", counter).ok;
  const jobs = await customerJobs(db, actor, me.id, undefined);
  return {
    id: me.id,
    name: me.name,
    phone: me.phone,
    messageLanguage: me.messageLanguage,
    mergedInto: kept ?? null,
    login: await loginStatus(db, me.id),
    garage: await garageOf(db, me.id),
    bookings: await bookingsOf(db, actor, me.id, now),
    jobs: jobs.jobs,
    jobsNextCursor: jobs.nextCursor,
    points: await pointsOf(db, me, now),
    tier: await tierOf(db, me, now),
    ...(await vouchersOf(db, me.id, now)),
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
