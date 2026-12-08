import { eq, sql } from "drizzle-orm";
import { customer, pointsLot } from "../db/schema/index.js";
import type { Writer } from "../jobs/change.js";

type Lot = typeof pointsLot.$inferSelect;

// a frozen Lot counts in neither the cached balance nor the Pending
async function moveCached(tx: Writer, lot: Lot, status: "available" | "pending", points: number) {
  const column = status === "available" ? customer.pointsBalance : customer.pointsPending;
  await tx
    .update(customer)
    .set({ [status === "available" ? "pointsBalance" : "pointsPending"]: sql`${column} + ${points}` })
    .where(eq(customer.id, lot.customerId));
}

// nothing in the Lot can be spent or become spendable while the request is open
export async function freeze(tx: Writer, lot: Lot | undefined) {
  if (!lot || (lot.status !== "available" && lot.status !== "pending")) return undefined;
  await tx.update(pointsLot).set({ status: "frozen" }).where(eq(pointsLot.id, lot.id));
  await moveCached(tx, lot, lot.status, -lot.remaining);
  return lot;
}

// back to Pending, or to spendable if its lock ran out while it was frozen
export async function thaw(tx: Writer, lot: Lot, now: Date): Promise<Lot> {
  if (lot.status !== "frozen") return lot;
  const status = lot.availableAt <= now ? "available" : "pending";
  await tx.update(pointsLot).set({ status }).where(eq(pointsLot.id, lot.id));
  await moveCached(tx, lot, status, lot.remaining);
  return { ...lot, status };
}
