import { and, eq, lte } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { bayClaim, booking, onlineCheckout } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";

const stillHeld = (id: string) => and(eq(booking.id, id), eq(booking.status, "tentative"));

// the Booking's open Deposit checkout can't be paid any more
export const expireOpenCheckout = (tx: Pick<Db, "update">, bookingId: string) =>
  tx
    .update(onlineCheckout)
    .set({ status: "expired" })
    .where(and(eq(onlineCheckout.bookingId, bookingId), eq(onlineCheckout.status, "open")));

// a Tentative Booking nobody paid for gives its Bay time back
export function holdRelease(deps: { db: Db; clock: Clock; audit: AuditWriter }): DueJob {
  const { db, clock, audit } = deps;
  return {
    name: "booking hold release",
    async run() {
      const now = await clock.now();
      const due = await db
        .select({ id: booking.id })
        .from(booking)
        .where(and(eq(booking.status, "tentative"), lte(booking.holdExpiresAt, now)));
      for (const { id } of due) {
        await db.transaction(async (tx) => {
          const [released] = await tx.update(booking).set({ status: "released" }).where(stillHeld(id)).returning();
          if (!released) return;
          await tx.delete(bayClaim).where(eq(bayClaim.bookingId, id));
          await expireOpenCheckout(tx, id);
          await audit.write(
            {
              action: "booking.release",
              actorLoginId: null,
              branchId: released.branchId,
              customerId: released.customerId,
              targetType: "booking",
              targetId: id,
              before: { status: "tentative" },
              after: { status: "released" },
              reason: "hold_expired",
            },
            {},
            tx,
          );
        });
      }
    },
  };
}
