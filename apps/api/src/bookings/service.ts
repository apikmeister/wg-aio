import { and, eq } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { newToken, sha256 } from "../auth/tokens.js";
import type { BayType } from "../catalogue.js";
import type { Db } from "../db/client.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import { bayClaim, booking, bookingLine, onlineCheckout, ownershipTransfer } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { sendBookingConfirmed } from "./confirmed.js";
import type { BranchSchedule, FreeBayOptions, Slot } from "./schedule.js";

type Reader = Pick<Db, "select">;
type Writer = Pick<Db, "select" | "insert">;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type NewBooking = typeof booking.$inferSelect;

// no 0/O or 1/I, so it reads out loud at the counter
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newBookingCode = () =>
  `B${Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("")}`;

// the checkout the Customer pays the Deposit through, open as long as the hold
async function openDepositCheckout(tx: Writer, held: NewBooking & { holdExpiresAt: Date }) {
  const [checkout] = await tx
    .insert(onlineCheckout)
    .values({
      purpose: "deposit",
      bookingId: held.id,
      amountSen: held.depositRequiredSen,
      expiresAt: held.holdExpiresAt,
      status: "open",
    })
    .returning({ id: onlineCheckout.id });
  return checkout!.id;
}

// a held Booking waits for its Deposit; any other is confirmed now
export async function holdOrConfirm(tx: Writer, outbox: Outbox, made: NewBooking) {
  const { holdExpiresAt } = made;
  if (holdExpiresAt) return openDepositCheckout(tx, { ...made, holdExpiresAt });
  await sendBookingConfirmed(tx, outbox, made.id);
  return null;
}

// a held claim stops only the Customer who made it; the owner carries on as normal
export async function claimHeldBy(db: Reader, vehicleId: string, customerId: string | null | undefined) {
  if (!customerId) return false;
  const [held] = await db
    .select({ id: ownershipTransfer.id })
    .from(ownershipTransfer)
    .where(
      and(
        eq(ownershipTransfer.vehicleId, vehicleId),
        eq(ownershipTransfer.toCustomerId, customerId),
        eq(ownershipTransfer.status, "held"),
      ),
    )
    .limit(1);
  return !!held;
}

type BookingFields = Omit<typeof booking.$inferInsert, "id" | "code" | "bayId" | "timeRange" | "qrTokenHash">;
type LineFields = Omit<typeof bookingLine.$inferInsert, "id" | "bookingId" | "seq">;

export type Claim = {
  schedule: BranchSchedule;
  slot: Slot;
  bayType: BayType;
  booking: BookingFields;
  lines: LineFields[];
};
export type Claimed = { row: NewBooking; bay: { id: string; code: string; type: BayType } };
type Steps<T> = { before?: (tx: Tx) => Promise<void>; after: (tx: Tx, made: Claimed) => Promise<T> };

class JustTaken extends Error {}

// the Booking, its lines and its Bay time in one transaction; undefined when someone else just took the time
export async function claimSlot<T>(db: Db, claim: Claim, { before, after }: Steps<T>): Promise<T | undefined> {
  const attempt = () =>
    db.transaction(async (tx) => {
      await before?.(tx);
      const [free] = await claim.schedule.withFreeBays(tx, [claim.slot], claim.bayType);
      if (!free) throw new JustTaken();
      const timeRange = `[${claim.slot.start.toISOString()},${claim.slot.end.toISOString()})`;
      const [row] = await tx
        .insert(booking)
        .values({
          ...claim.booking,
          code: newBookingCode(),
          bayId: free.bay.id,
          timeRange,
          qrTokenHash: sha256(newToken()),
        })
        .returning();
      await tx.insert(bookingLine).values(claim.lines.map((line, i) => ({ ...line, bookingId: row!.id, seq: i + 1 })));
      await tx.insert(bayClaim).values({ bayId: free.bay.id, timeRange, bookingId: row!.id });
      return after(tx, { row: row!, bay: free.bay });
    });
  try {
    // two holds inserting the same Bay time at once can deadlock and Postgres aborts one; trying again waits for the other
    return await attempt().catch((e: unknown) => {
      if (isDeadlock(e)) return attempt();
      throw e;
    });
  } catch (e) {
    if (e instanceof JustTaken || isExclusionViolation(e) || isDeadlock(e)) return undefined;
    throw e;
  }
}

// what the loser of a race sees instead
export async function nextStarts(
  db: Reader,
  schedule: BranchSchedule,
  slots: Slot[],
  after: Date,
  bayType: BayType,
  options: FreeBayOptions = {},
) {
  const free = await schedule.withFreeBays(
    db,
    slots.filter((s) => s.start > after),
    bayType,
    options,
  );
  return free.slice(0, 3).map((s) => s.start.toISOString());
}
