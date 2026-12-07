import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { bay, customer, job, photo, vehicle } from "../db/schema/index.js";
import { iso } from "../time.js";
import { agreedWorkView } from "./agreed-work.js";

// the Customer's first name only: a Detailer never sees their phone, Points or history
export async function detailerJobView(db: Pick<Db, "select">, row: typeof job.$inferSelect) {
  const [about] = await db
    .select({
      name: customer.name,
      vehicle: { make: vehicle.make, model: vehicle.model, colour: vehicle.colour, plate: vehicle.plate },
      bay: { id: bay.id, code: bay.code },
      start: sql<string>`lower(${job.occupiedRange})`,
      end: sql<string>`upper(${job.occupiedRange})`,
    })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
    .innerJoin(bay, eq(bay.id, job.bayId))
    .where(eq(job.id, row.id));
  const work = await agreedWorkView(db, row);
  const photos = await db
    .select({ id: photo.id, purpose: photo.purpose })
    .from(photo)
    .where(eq(photo.ownerId, row.id))
    .orderBy(asc(photo.id));
  return {
    id: row.id,
    code: row.code,
    step: row.step,
    bay: about!.bay,
    start: iso(about!.start),
    end: iso(about!.end),
    customer: { firstName: about!.name.trim().split(/\s+/)[0]! },
    vehicle: about!.vehicle,
    damageNotes: row.damageNotes,
    agreedWork: {
      version: work.version,
      status: work.status,
      lines: work.lines.map(({ name, customDescription, durationMin }) => ({ name, customDescription, durationMin })),
    },
    photos,
  };
}
