import { asc, eq } from "drizzle-orm";
import { newReferralCode } from "./auth/tokens.js";
import type { Db } from "./db/client.js";
import { customer, vehicle } from "./db/schema/index.js";

type Reader = Pick<Db, "select">;

// what staff see when they find a Customer at the counter
export const customerCard = { id: customer.id, name: customer.name, phone: customer.phone };
export const vehicleCard = {
  id: vehicle.id,
  plate: vehicle.plate,
  make: vehicle.make,
  model: vehicle.model,
  sizeClass: vehicle.sizeClass,
};

export const NEW_CUSTOMER_TIER = "silver" as const;
// no Customer has the nil id, so a new phone reads the current Booking Terms as not yet accepted
export const NOBODY = "00000000-0000-0000-0000-000000000000";

export async function customerByPhone(db: Reader, phone: string) {
  const [found] = await db.select().from(customer).where(eq(customer.phone, phone));
  return found;
}

export const garageOf = (db: Reader, customerId: string) =>
  db
    .select(vehicleCard)
    .from(vehicle)
    .where(eq(vehicle.ownerCustomerId, customerId))
    .orderBy(asc(vehicle.createdAt), asc(vehicle.id));

// a Customer staff sign up at the counter
export const newCustomerRow = (
  fields: Pick<typeof customer.$inferInsert, "phone" | "name" | "messageLanguage"> & { id?: string },
) => ({ ...fields, tier: NEW_CUSTOMER_TIER, referralCode: newReferralCode() });
