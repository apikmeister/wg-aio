import { and, eq, inArray, sql } from "drizzle-orm";
import { heaviest, roundToGrid } from "../bookings/schedule.js";
import type { BayType } from "../catalogue.js";
import type { Db } from "../db/client.js";
import { bookingLine, quotationLine, service, serviceRate } from "../db/schema/index.js";
import type { WorkLine } from "../jobs/agreed-work.js";

type Reader = Pick<Db, "select">;
export type SizeClass = (typeof serviceRate.$inferSelect)["sizeClass"];
// how long the work takes and the lightest Bay type that takes it
export type Work = { workMin: number; bayType: BayType };
export type WalkInWork = Work & { lines: WorkLine[] };

// how long a Booking's lines take and the lightest Bay type that fits them all
export async function bookingWork(db: Reader, bookingId: string): Promise<Work> {
  const rows = await db
    .select({ durationMin: bookingLine.durationMin, bayType: service.bayType })
    .from(bookingLine)
    .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
    .leftJoin(service, eq(service.id, sql`coalesce(${bookingLine.serviceId}, ${quotationLine.serviceId})`))
    .where(eq(bookingLine.bookingId, bookingId));
  // work with no catalogue Service behind it only goes to a Film Bay
  const types = rows.map((r) => r.bayType ?? "film");
  return {
    workMin: roundToGrid(rows.reduce((sum, r) => sum + r.durationMin, 0)),
    bayType: heaviest(types),
  };
}

// the lightest Bay type each Booking's work fits, for a whole board at once
export async function bayNeeds(db: Reader, bookingIds: string[]) {
  const rows = bookingIds.length
    ? await db
        .select({ bookingId: bookingLine.bookingId, bayType: service.bayType })
        .from(bookingLine)
        .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
        .leftJoin(service, eq(service.id, sql`coalesce(${bookingLine.serviceId}, ${quotationLine.serviceId})`))
        .where(inArray(bookingLine.bookingId, bookingIds))
    : [];
  const needs = new Map<string, BayType[]>();
  for (const r of rows) needs.set(r.bookingId, [...(needs.get(r.bookingId) ?? []), r.bayType ?? "film"]);
  return (bookingId: string) => heaviest(needs.get(bookingId) ?? []);
}

// a Walk-in's Services at the car's Size Class, in the order they run
export async function walkInWork(
  db: Reader,
  serviceIds: string[],
  sizeClass: SizeClass,
): Promise<WalkInWork | undefined> {
  const rows = await db
    .select({ id: service.id, sort: service.sort, bayType: service.bayType, rate: serviceRate })
    .from(service)
    .innerJoin(serviceRate, and(eq(serviceRate.serviceId, service.id), eq(serviceRate.sizeClass, sizeClass)))
    .where(inArray(service.id, serviceIds));
  if (rows.length !== serviceIds.length) return undefined;
  rows.sort((a, b) => a.sort - b.sort);
  const lines: WorkLine[] = rows.map((r) => ({
    serviceId: r.id,
    quotationLineId: null,
    customDescription: null,
    priceSen: r.rate.priceSen,
    durationMin: r.rate.durationMin,
    tierDiscountable: true,
  }));
  return {
    workMin: roundToGrid(lines.reduce((sum, l) => sum + l.durationMin, 0)),
    bayType: heaviest(rows.map((r) => r.bayType)),
    lines,
  };
}
