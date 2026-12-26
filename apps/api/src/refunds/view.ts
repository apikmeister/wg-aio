import { and, eq, isNotNull, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Login as Actor, Target } from "../auth/permissions.js";
import { branchRef } from "../club/branch-ref.js";
import { factColumns, factsFor } from "../customers/facts.js";
import type { Db } from "../db/client.js";
import { branch, carSale, customer, job, listing, login, refundRequest, vehicle } from "../db/schema/index.js";
import { micros } from "../http/cursor.js";
import { workOf } from "../jobs/work.js";
import { carTitle } from "../showroom/lookups.js";
import { mytIso } from "../time.js";
import { earnedLot, paymentsOf, pointsClawedBackBy, pointsReturnedBy, refundOf, refundsBy } from "./refund-of.js";

type Reader = Pick<Db, "select" | "selectDistinctOn">;

const raiser = alias(login, "raiser");
const decider = alias(login, "decider");
export const raisedMicros = micros(refundRequest.createdAt);

export function selectRefunds(db: Reader, where: (SQL | undefined)[]) {
  return db
    .select({
      r: refundRequest,
      job: { id: job.id, code: job.code, bookingId: job.bookingId },
      sale: { id: carSale.id },
      car: { year: vehicle.year, make: vehicle.make, model: vehicle.model },
      customer: { id: customer.id, name: customer.name },
      facts: factColumns(refundRequest.id),
      branch: { id: branch.id, code: branch.code, name: branch.name },
      raiserName: raiser.staffDisplayName,
      deciderName: decider.staffDisplayName,
      raisedMicros,
    })
    .from(refundRequest)
    .leftJoin(job, eq(job.id, refundRequest.jobId))
    .leftJoin(carSale, eq(carSale.id, refundRequest.carSaleId))
    .leftJoin(listing, eq(listing.id, carSale.listingId))
    .leftJoin(vehicle, eq(vehicle.id, listing.vehicleId))
    .innerJoin(customer, eq(customer.id, sql`coalesce(${job.customerId}, ${carSale.buyerCustomerId})`))
    .leftJoin(branch, eq(branch.id, job.branchId))
    .innerJoin(raiser, eq(raiser.id, refundRequest.raisedByLoginId))
    .leftJoin(decider, eq(decider.id, refundRequest.decidedByLoginId))
    .where(and(...where));
}

type Row = Awaited<ReturnType<typeof selectRefunds>>[number];

// whoever decides sees every request; the rest see the kinds they may raise, where they may raise them
export function visibleTo(actor: Actor) {
  if (holdsPermission(actor, "refund.approve")) return undefined;
  const raises = (target: Target) => can(actor, "refund.raise", target).ok;
  const jobs = raises({ refundOf: "job" })
    ? isNotNull(refundRequest.jobId)
    : actor.branchId && raises({ refundOf: "job", branchId: actor.branchId })
      ? eq(job.branchId, actor.branchId)
      : undefined;
  const sales = raises({ refundOf: "car_sale" }) ? isNotNull(refundRequest.carSaleId) : undefined;
  return or(jobs, sales) ?? sql`false`;
}

export async function refundView(db: Reader, actor: Actor, row: Row) {
  const { r } = row;
  const of = refundOf(r);
  const thisOne = eq(refundRequest.id, r.id);
  const [money, lot, refunds, clawed, returned, work] = await Promise.all([
    paymentsOf(db, of),
    earnedLot(db, of),
    refundsBy(db, r.id),
    pointsClawedBackBy(db, thisOne),
    pointsReturnedBy(db, thisOne),
    row.job?.id ? workOf(db, [], [row.job]) : undefined,
  ]);
  const open = r.status === "open";
  const mayDecide = open && can(actor, "refund.approve", { customerId: row.customer.id }).ok;
  return {
    id: r.id,
    kind: of.kind,
    job: row.job?.id ? { id: row.job.id, code: row.job.code } : null,
    carSale: row.sale?.id && row.car ? { id: row.sale.id, car: carTitle(row.car) } : null,
    customer: row.customer,
    facts: factsFor(actor, row.facts),
    services: row.job?.id && work ? work.job(row.job).services : [],
    branch: row.branch?.id ? branchRef(row.branch) : null,
    amountSen: r.amountSen,
    isFull: r.isFull,
    paidSen: money.paidSen,
    refundedSen: money.refundedSen,
    reason: r.reason,
    status: r.status,
    lot: lot ? { id: lot.id, points: lot.amount, remaining: lot.remaining, status: lot.status } : null,
    raisedBy: { id: r.raisedByLoginId, name: row.raiserName ?? "" },
    raisedAt: mytIso(r.createdAt),
    decidedBy: r.decidedByLoginId ? { id: r.decidedByLoginId, name: row.deciderName ?? "" } : null,
    decidedAt: r.decidedAt ? mytIso(r.decidedAt) : null,
    refunds: refunds.map((p) => ({
      id: p.id,
      method: p.method,
      amountSen: p.amountSen,
      refundsPaymentId: p.refundsPaymentId!,
    })),
    pointsClawedBack: clawed,
    pointsReturned: returned,
    canApprove: mayDecide,
    canReject: mayDecide,
  };
}

export async function oneRefund(db: Reader, actor: Actor, id: string) {
  const [row] = await selectRefunds(db, [eq(refundRequest.id, id)]);
  return refundView(db, actor, row!);
}
