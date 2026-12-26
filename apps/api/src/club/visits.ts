import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { booking, branch, job, vehicle } from "../db/schema/index.js";
import { agreedWorkView } from "../jobs/agreed-work.js";
import { amountDue, loadBill } from "../jobs/bill.js";
import { iso } from "../time.js";
import { branchRef } from "./branch-ref.js";
import { agreedServices } from "./garage.js";

const branchCols = { id: branch.id, code: branch.code, name: branch.name };
const vehicleCols = { id: vehicle.id, plate: vehicle.plate, make: vehicle.make, model: vehicle.model };

// confirmed Bookings that haven't ended yet, soonest first
export async function upcomingVisits(db: Db, customerId: string, now: Date) {
  const rows = await db
    .select({
      b: booking,
      start: sql<string>`lower(${booking.timeRange})`,
      end: sql<string>`upper(${booking.timeRange})`,
      branch: branchCols,
      vehicle: vehicleCols,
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
    .orderBy(asc(sql`lower(${booking.timeRange})`), asc(booking.id));
  return rows.map((row) => ({
    id: row.b.id,
    code: row.b.code,
    status: row.b.status,
    start: iso(row.start),
    end: iso(row.end),
    branch: branchRef(row.branch),
    vehicle: row.vehicle,
  }));
}

// the Customer's Jobs not collected or cancelled yet
export async function activeJobs(db: Db, customerId: string, now: Date) {
  const rows = await db
    .select({
      j: job,
      start: sql<string>`lower(${job.occupiedRange})`,
      end: sql<string>`upper(${job.occupiedRange})`,
      branch: branchCols,
      vehicle: vehicleCols,
    })
    .from(job)
    .innerJoin(branch, eq(branch.id, job.branchId))
    .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
    .where(and(eq(job.customerId, customerId), notInArray(job.step, ["collected", "cancelled"])))
    .orderBy(asc(sql`lower(${job.occupiedRange})`), asc(job.id));
  return Promise.all(
    rows.map(async (row) => ({
      id: row.j.id,
      code: row.j.code,
      step: row.j.step,
      branch: branchRef(row.branch),
      vehicle: row.vehicle,
      start: iso(row.start),
      readyAround: iso(row.end),
      awaitingCustomer: (await agreedWorkView(db, row.j)).awaitingCustomer,
      amountDueSen: row.j.step === "ready" ? amountDue(await loadBill(db, row.j, now)) : null,
    })),
  );
}

// the last collected Job on a car that's still theirs
export async function lastVisit(db: Db, customerId: string) {
  const [last] = await db
    .select({ id: job.id, branch: branchCols, vehicle: vehicleCols })
    .from(job)
    .innerJoin(branch, eq(branch.id, job.branchId))
    .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
    .where(and(eq(job.customerId, customerId), eq(vehicle.ownerCustomerId, customerId), eq(job.step, "collected")))
    .orderBy(desc(sql`lower(${job.occupiedRange})`), desc(job.id))
    .limit(1);
  if (!last) return null;
  const services = await agreedServices(db, [last.id]);
  return {
    branch: branchRef(last.branch),
    vehicle: last.vehicle,
    services: services.names(last.id),
    ...services.again(last.id),
  };
}
