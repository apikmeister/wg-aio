import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { MergeBlocker, MergeMoves } from "@wg/contract";
import type { Db } from "../db/client.js";
import {
  booking,
  carSale,
  customer,
  job,
  login,
  pointsHold,
  pointsLot,
  refundRequest,
  vehicle,
  voucher,
} from "../db/schema/index.js";
import { maskPhone } from "../phone.js";

type Reader = Pick<Db, "select">;
export type CustomerRow = typeof customer.$inferSelect;
type Moves = z.infer<typeof MergeMoves>;
type Blocker = z.infer<typeof MergeBlocker>;

export const OPEN_LOT_STATUSES = ["pending", "available", "frozen"] as const;

export const mergeSide = (row: CustomerRow) => ({
  id: row.id,
  name: row.name,
  phone: maskPhone(row.phone),
  tier: row.tier,
});

async function countOf(db: Reader, table: PgTable, column: AnyPgColumn, customerId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(table)
    .where(eq(column, customerId));
  return row!.n;
}

// the Lots still holding Points, which a merge closes and makes again on the record kept
export const openLotsOf = (customerId: string) =>
  and(eq(pointsLot.customerId, customerId), inArray(pointsLot.status, OPEN_LOT_STATUSES), gt(pointsLot.remaining, 0));

// what a Customer holds that a merge would move, as counts and Points
export async function holdings(db: Reader, row: CustomerRow) {
  const lots = await db
    .select({
      status: pointsLot.status,
      n: sql<number>`count(*)::int`,
      points: sql<number>`sum(${pointsLot.remaining})::int`,
    })
    .from(pointsLot)
    .where(openLotsOf(row.id))
    .groupBy(pointsLot.status);
  const pointsIn = (pending: boolean) =>
    lots.filter((l) => (l.status === "pending") === pending).reduce((total, l) => total + l.points, 0);
  return {
    vehicles: await countOf(db, vehicle, vehicle.ownerCustomerId, row.id),
    bookings: await countOf(db, booking, booking.customerId, row.id),
    jobs: await countOf(db, job, job.customerId, row.id),
    vouchers: await countOf(db, voucher, voucher.customerId, row.id),
    lots: lots.reduce((total, l) => total + l.n, 0),
    points: pointsIn(false),
    pendingPoints: pointsIn(true),
    debt: Math.max(0, -row.pointsBalance),
  };
}

export async function loginsOf(db: Reader, survivorId: string, otherId: string) {
  const rows = await db
    .select()
    .from(login)
    .where(inArray(login.customerId, [survivorId, otherId]));
  return {
    kept: rows.find((r) => r.customerId === survivorId),
    other: rows.find((r) => r.customerId === otherId),
  };
}

type Logins = Awaited<ReturnType<typeof loginsOf>>;

export function loginPlan({ kept, other }: Logins): Pick<Moves, "login" | "emailMoves"> {
  if (!other) return { login: "none", emailMoves: false };
  if (!kept) return { login: "move_other", emailMoves: false };
  // a Staff Login's email opens WG Admin, so nobody else's ever lands on it
  return { login: "disable_other", emailMoves: !kept.email && !!other.email && !kept.staffRole };
}

export async function mergeMoves(db: Reader, survivor: CustomerRow, other: CustomerRow): Promise<Moves> {
  return { ...(await holdings(db, other)), ...loginPlan(await loginsOf(db, survivor.id, other.id)) };
}

async function hasLiveHold(db: Reader, customerId: string, now: Date) {
  const [row] = await db
    .select({ id: pointsHold.id })
    .from(pointsHold)
    .where(and(eq(pointsHold.customerId, customerId), eq(pointsHold.status, "held"), gt(pointsHold.expiresAt, now)))
    .limit(1);
  return !!row;
}

// a Refund Request still open on one of their Jobs or cars
async function hasOpenRefund(db: Reader, customerId: string) {
  const [row] = await db
    .select({ id: refundRequest.id })
    .from(refundRequest)
    .leftJoin(job, eq(job.id, refundRequest.jobId))
    .leftJoin(carSale, eq(carSale.id, refundRequest.carSaleId))
    .where(
      and(
        eq(refundRequest.status, "open"),
        sql`coalesce(${job.customerId}, ${carSale.buyerCustomerId}) = ${customerId}`,
      ),
    )
    .limit(1);
  return !!row;
}

// a hold only matters on the record whose Lots move
export async function mergeBlockers(db: Reader, survivor: CustomerRow, other: CustomerRow, now: Date) {
  const blockers: Blocker[] = [];
  if (await hasLiveHold(db, other.id, now)) blockers.push({ reason: "points_on_hold", customerId: other.id });
  for (const row of [survivor, other]) {
    if (await hasOpenRefund(db, row.id)) blockers.push({ reason: "refund_open", customerId: row.id });
  }
  for (const row of [survivor, other]) {
    if (row.mergedIntoId) blockers.push({ reason: "already_merged", customerId: row.id });
  }
  // that Login would be switched off or moved to another phone, and WG Admin with it; the other way round is fine
  const { other: theirs } = await loginsOf(db, survivor.id, other.id);
  if (theirs?.staffRole) blockers.push({ reason: "staff_login", customerId: other.id });
  return blockers;
}
