import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import type { z } from "zod";
import type { CustomerProfile, Translated } from "@wg/contract";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import { branchRef } from "../club/branch-ref.js";
import { qualifyingAt } from "../club/tiers.js";
import { garageOf } from "../customers.js";
import type { Db } from "../db/client.js";
import {
  branch,
  company,
  customer,
  job,
  login,
  pointsHold,
  pointsHoldLot,
  pointsLot,
  pointsMovement,
  reward,
  tierChange,
  vehicle,
  voucher,
} from "../db/schema/index.js";
import { mytIso } from "../time.js";

type Reader = Pick<Db, "select">;
type Row = typeof customer.$inferSelect;
type Profile = z.infer<typeof CustomerProfile>;

const MOVEMENTS = 100;

async function loginStatus(db: Reader, customerId: string): Promise<Profile["login"]> {
  const [row] = await db.select().from(login).where(eq(login.customerId, customerId));
  if (!row) return { status: "unclaimed", email: null, emailVerified: false };
  return { status: row.disabledAt ? "disabled" : "active", email: row.email, emailVerified: !!row.emailVerifiedAt };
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
  return rows.map((r) => ({
    id: r.job.id,
    code: r.job.code,
    step: r.job.step,
    branch: branchRef(r.branch),
    vehicle: r.vehicle,
    start: mytIso(r.start),
    collectedAt: r.job.collectedAt ? mytIso(r.job.collectedAt) : null,
    readOnly: !can(actor, "job.view", { branchId: r.job.branchId, customerId }).ok,
  }));
}

async function pointsOf(db: Reader, me: Row, now: Date): Promise<Profile["points"]> {
  const lots = await db
    .select({ lot: pointsLot, companyName: company.displayName })
    .from(pointsLot)
    .innerJoin(company, eq(company.id, pointsLot.companyId))
    .where(eq(pointsLot.customerId, me.id))
    .orderBy(asc(pointsLot.expiresAt), asc(pointsLot.id));
  const movements = await db
    .select({ m: pointsMovement, companyName: company.displayName })
    .from(pointsMovement)
    .innerJoin(company, eq(company.id, pointsMovement.companyId))
    .where(eq(pointsMovement.customerId, me.id))
    .orderBy(desc(pointsMovement.at), desc(pointsMovement.id))
    .limit(MOVEMENTS);
  const [held] = await db
    .select({ points: sql<number>`coalesce(sum(${pointsHoldLot.points}), 0)::int` })
    .from(pointsHoldLot)
    .innerJoin(pointsHold, eq(pointsHold.id, pointsHoldLot.holdId))
    .where(and(eq(pointsHold.customerId, me.id), eq(pointsHold.status, "held"), gt(pointsHold.expiresAt, now)));
  return {
    balance: me.pointsBalance,
    pending: me.pointsPending,
    debt: Math.max(0, -me.pointsBalance),
    onHold: held!.points,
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

async function tierOf(db: Reader, me: Row, now: Date): Promise<Profile["tier"]> {
  const history = await db
    .select()
    .from(tierChange)
    .where(eq(tierChange.customerId, me.id))
    .orderBy(desc(tierChange.at), desc(tierChange.createdAt));
  const held = me.tier === "black" && me.blackInvitedUntil && me.blackInvitedUntil > now;
  return {
    tier: me.tier,
    qualifying: await qualifyingAt(db, me.id, now),
    heldUntil: held ? mytIso(me.blackInvitedUntil!) : null,
    history: history.map((h) => ({ fromTier: h.fromTier, toTier: h.toTier, reason: h.reason, at: mytIso(h.at) })),
  };
}

async function vouchersOf(db: Reader, customerId: string) {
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
    status: v.status,
    name: name as z.infer<typeof Translated> | null,
    company: { id: v.companyId, name: companyName },
    expiresAt: mytIso(v.expiresAt),
  }));
}

// everything Front Desk, a Branch Manager or the Owner sees when they open a Customer
export async function customerProfile(db: Reader, actor: Actor, me: Row, now: Date): Promise<Profile> {
  const [kept] = me.mergedIntoId
    ? await db.select({ id: customer.id, name: customer.name }).from(customer).where(eq(customer.id, me.mergedIntoId))
    : [];
  const live = !me.mergedIntoId;
  return {
    id: me.id,
    name: me.name,
    phone: me.phone,
    messageLanguage: me.messageLanguage,
    mergedInto: kept ?? null,
    login: await loginStatus(db, me.id),
    garage: await garageOf(db, me.id),
    jobs: await jobsOf(db, actor, me.id),
    points: await pointsOf(db, me, now),
    tier: await tierOf(db, me, now),
    vouchers: await vouchersOf(db, me.id),
    can: {
      adjust: live && holdsPermission(actor, "points.adjust"),
      merge: live && holdsPermission(actor, "customer.merge"),
      inviteBlack: live && holdsPermission(actor, "tier.inviteBlack"),
    },
  };
}
