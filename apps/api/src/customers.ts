import { asc, eq } from "drizzle-orm";
import { newReferralCode } from "./auth/tokens.js";
import { tierCheckAt } from "./club/schedule.js";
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

// merged records are never merged again, so chains stay short
const MAX_MERGE_HOPS = 10;

// every Points change queues up behind the Customer's row
export async function lockCustomer(tx: Reader, customerId: string) {
  const [me] = await tx.select().from(customer).where(eq(customer.id, customerId)).for("update");
  return me!;
}

// a merged record's phone finds the record it was merged into
export async function customerByPhone(db: Reader, phone: string) {
  let [found] = await db.select().from(customer).where(eq(customer.phone, phone));
  for (let hops = 0; found?.mergedIntoId && hops < MAX_MERGE_HOPS; hops++) {
    [found] = await db.select().from(customer).where(eq(customer.id, found.mergedIntoId));
  }
  return found;
}

export const garageOf = (db: Reader, customerId: string) =>
  db
    .select(vehicleCard)
    .from(vehicle)
    .where(eq(vehicle.ownerCustomerId, customerId))
    .orderBy(asc(vehicle.createdAt), asc(vehicle.id));

// a new Customer, signed up at the counter or by their first sign-in; the next monthly Tier check is theirs
export const newCustomerRow = (
  fields: Pick<typeof customer.$inferInsert, "phone" | "name" | "messageLanguage"> & { id?: string },
  now: Date,
) => ({ ...fields, tier: NEW_CUSTOMER_TIER, referralCode: newReferralCode(), tierCheckedAt: tierCheckAt(now) });
