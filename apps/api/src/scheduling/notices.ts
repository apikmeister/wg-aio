import { eq, sql } from "drizzle-orm";
import { dayAndTime } from "../bookings/confirmed.js";
import { bay, booking, branch } from "../db/schema/index.js";
import type { Writer } from "../jobs/change.js";
import { inLanguage, tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";

const branchNames = async (tx: Writer, branchId: string) =>
  (await tx.select({ name: branch.name }).from(branch).where(eq(branch.id, branchId)))[0]!.name;

const TEMPLATE = { moved: "bookingMoved", rescheduled: "bookingRescheduled", delay: "delayNotice" } as const;

// "Booking moved" after an auto-move or a reschedule, or a "Delay notice" when no Bay could take it
export async function sendBookingNotice(tx: Writer, outbox: Outbox, bookingId: string, kind: keyof typeof TEMPLATE) {
  const [row] = await tx
    .select({
      code: booking.code,
      customerId: booking.customerId,
      branchId: booking.branchId,
      bayCode: bay.code,
      start: sql<string>`lower(${booking.timeRange})`,
      readyAt: sql<string>`upper(${booking.timeRange})`,
    })
    .from(booking)
    .innerJoin(bay, eq(bay.id, booking.bayId))
    .where(eq(booking.id, bookingId));
  const { code, customerId, branchId, bayCode } = row!;
  const names = await branchNames(tx, branchId);
  const start = new Date(row!.start);
  await tellCustomer(tx, outbox, customerId, {
    event: kind === "delay" ? "booking.delay" : "booking.moved",
    template: TEMPLATE[kind],
    values: (language) => ({
      code,
      branch: inLanguage(names, language),
      start: dayAndTime(start),
      ready: dayAndTime(new Date(row!.readyAt)),
      bay: bayCode,
    }),
    params: { bookingId, code, branch: names, bay: bayCode, start: start.toISOString() },
  });
}

// "Your turn" when a Vehicle leaves the Walk-in Queue for a Bay
export async function sendYourTurn(
  tx: Writer,
  outbox: Outbox,
  turn: { customerId: string; branchId: string; jobId: string; bayCode: string },
) {
  const names = await branchNames(tx, turn.branchId);
  await tellCustomer(tx, outbox, turn.customerId, {
    event: "walk_in.your_turn",
    template: "yourTurn",
    values: (language) => ({ branch: inLanguage(names, language), bay: turn.bayCode }),
    params: { jobId: turn.jobId, branch: names, bay: turn.bayCode },
  });
}
