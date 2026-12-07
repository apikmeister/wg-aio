import { desc, eq, sql } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { vehicle } from "./db/schema/index.js";

// the same rule as the generated vehicle.plate_normalised column: capitals and digits only
export const normalisePlate = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, "");

// how a plate is kept: capitals, single spaces
export const tidyPlate = (plate: string) => plate.trim().toUpperCase().replace(/\s+/g, " ");

// one add per plate at a time, so two taps can't make two Vehicles; held until the transaction ends
export async function vehiclesWithPlate(tx: Pick<Db, "select" | "execute">, key: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`vehicle-plate:${key}`}, 0))`);
  return tx
    .select()
    .from(vehicle)
    .where(eq(vehicle.plateNormalised, key))
    .orderBy(desc(vehicle.updatedAt), desc(vehicle.id));
}
