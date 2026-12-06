import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { booking, branch, vehicle } from "../db/schema/index.js";
import { iso } from "../time.js";
import { branchRef } from "./branch-ref.js";

// the soonest confirmed Booking that hasn't ended yet
export async function nextVisit(db: Db, customerId: string, now: Date) {
  const [row] = await db
    .select({
      b: booking,
      start: sql<string>`lower(${booking.timeRange})`,
      end: sql<string>`upper(${booking.timeRange})`,
      branch: { id: branch.id, code: branch.code, name: branch.name },
      vehicle: { id: vehicle.id, plate: vehicle.plate, make: vehicle.make, model: vehicle.model },
    })
    .from(booking)
    .innerJoin(branch, eq(branch.id, booking.branchId))
    .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
    .where(
      and(
        eq(booking.customerId, customerId),
        eq(booking.status, "confirmed"),
        sql`upper(${booking.timeRange}) > ${now.toISOString()}`,
      ),
    )
    .orderBy(asc(sql`lower(${booking.timeRange})`), asc(booking.id))
    .limit(1);
  if (!row) return null;
  return {
    id: row.b.id,
    code: row.b.code,
    status: row.b.status,
    start: iso(row.start),
    end: iso(row.end),
    branch: branchRef(row.branch),
    vehicle: row.vehicle,
  };
}
