import type { Translated } from "@wg/contract";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { dayAndTime } from "../bookings/confirmed.js";
import { bay, booking, branch, customer, notification } from "../db/schema/index.js";
import type { Writer } from "../jobs/change.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";

async function recipient(tx: Writer, customerId: string, branchId: string) {
  const [to] = await tx
    .select({ phone: customer.phone, language: customer.messageLanguage, branchName: branch.name })
    .from(customer)
    .innerJoin(branch, eq(branch.id, branchId))
    .where(eq(customer.id, customerId));
  const names = to!.branchName as z.infer<typeof Translated>;
  return { ...to!, branch: names[to!.language] ?? names.en, names };
}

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
  const to = await recipient(tx, customerId, branchId);
  const start = new Date(row!.start);
  const event = kind === "delay" ? "booking.delay" : "booking.moved";
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: customerId,
      toAddress: to.phone,
      language: to.language,
      event,
      body: render(TEMPLATE[kind], to.language, {
        code,
        branch: to.branch,
        start: dayAndTime(start),
        ready: dayAndTime(new Date(row!.readyAt)),
        bay: bayCode,
      }),
    },
    tx,
  );
  await tx.insert(notification).values({
    customerId,
    event,
    params: { bookingId, code, branch: to.names, bay: bayCode, start: start.toISOString() },
  });
}

// "Your turn" when a car leaves the Walk-in Queue for a Bay
export async function sendYourTurn(
  tx: Writer,
  outbox: Outbox,
  turn: { customerId: string; branchId: string; jobId: string; bayCode: string },
) {
  const to = await recipient(tx, turn.customerId, turn.branchId);
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: turn.customerId,
      toAddress: to.phone,
      language: to.language,
      event: "walk_in.your_turn",
      body: render("yourTurn", to.language, { branch: to.branch, bay: turn.bayCode }),
    },
    tx,
  );
  await tx.insert(notification).values({
    customerId: turn.customerId,
    event: "walk_in.your_turn",
    params: { jobId: turn.jobId, branch: to.names, bay: turn.bayCode },
  });
}
