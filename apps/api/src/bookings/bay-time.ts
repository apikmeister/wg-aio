import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { bayClaim, booking } from "../db/schema/index.js";
import type { Slot } from "./schedule.js";

type Row = typeof booking.$inferSelect;
export type FoundBooking = { row: Row; start: Date; end: Date };

// the Booking with its start and end read off its time range; locked when asked
export async function loadBooking(
  db: Pick<Db, "select">,
  id: string,
  { lock = false } = {},
): Promise<FoundBooking | undefined> {
  const query = db
    .select({
      row: booking,
      start: sql<string>`lower(${booking.timeRange})`,
      end: sql<string>`upper(${booking.timeRange})`,
    })
    .from(booking)
    .where(eq(booking.id, id));
  const [found] = lock ? await query.for("update") : await query;
  return found && { row: found.row, start: new Date(found.start), end: new Date(found.end) };
}

// the Booking and its Bay claim move together; false when the Booking is no longer in one of these statuses
export async function moveBayTime(
  tx: Pick<Db, "update">,
  bookingId: string,
  to: { bayId: string; slot: Slot },
  statuses: readonly Row["status"][],
) {
  const timeRange = `[${to.slot.start.toISOString()},${to.slot.end.toISOString()})`;
  const [moved] = await tx
    .update(booking)
    .set({ bayId: to.bayId, timeRange, clashJobId: null })
    .where(and(eq(booking.id, bookingId), inArray(booking.status, [...statuses])))
    .returning({ id: booking.id });
  if (!moved) return false;
  // the exclusion constraint on bay_claim refuses it if someone else has the time
  await tx.update(bayClaim).set({ bayId: to.bayId, timeRange }).where(eq(bayClaim.bookingId, bookingId));
  return true;
}
