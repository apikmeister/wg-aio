import type { Translated } from "@wg/contract";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { dayAndTime } from "../bookings/confirmed.js";
import type { Db } from "../db/client.js";
import { bay, booking, branch, customer, notification } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";

type Via = Pick<Db, "select" | "insert">;

async function recipient(via: Via, customerId: string, branchId: string) {
  const [to] = await via
    .select({ phone: customer.phone, language: customer.messageLanguage, branchName: branch.name })
    .from(customer)
    .innerJoin(branch, eq(branch.id, branchId))
    .where(eq(customer.id, customerId));
  const names = to!.branchName as z.infer<typeof Translated>;
  return { ...to!, branch: names[to!.language] ?? names.en, names };
}

// "Booking moved" after an auto-move, or a "Delay notice" when no Bay could take it
export async function sendBookingNotice(via: Via, outbox: Outbox, bookingId: string, kind: "moved" | "delay") {
  const [row] = await via
    .select({
      code: booking.code,
      customerId: booking.customerId,
      branchId: booking.branchId,
      bayCode: bay.code,
      start: sql<string>`lower(${booking.timeRange})`,
    })
    .from(booking)
    .innerJoin(bay, eq(bay.id, booking.bayId))
    .where(eq(booking.id, bookingId));
  const { code, customerId, branchId, bayCode } = row!;
  const to = await recipient(via, customerId, branchId);
  const start = new Date(row!.start);
  const event = kind === "moved" ? "booking.moved" : "booking.delay";
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: customerId,
      toAddress: to.phone,
      language: to.language,
      event,
      body: render(kind === "moved" ? "bookingMoved" : "delayNotice", to.language, {
        code,
        branch: to.branch,
        start: dayAndTime(start),
        bay: bayCode,
      }),
    },
    via,
  );
  await via.insert(notification).values({
    customerId,
    event,
    params: { bookingId, code, branch: to.names, bay: bayCode, start: start.toISOString() },
  });
}

// "Your turn" when a car leaves the Walk-in Queue for a Bay
export async function sendYourTurn(
  via: Via,
  outbox: Outbox,
  turn: { customerId: string; branchId: string; jobId: string; bayCode: string },
) {
  const to = await recipient(via, turn.customerId, turn.branchId);
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: turn.customerId,
      toAddress: to.phone,
      language: to.language,
      event: "walk_in.your_turn",
      body: render("yourTurn", to.language, { branch: to.branch, bay: turn.bayCode }),
    },
    via,
  );
  await via.insert(notification).values({
    customerId: turn.customerId,
    event: "walk_in.your_turn",
    params: { jobId: turn.jobId, branch: to.names, bay: turn.bayCode },
  });
}
