import type { Translated } from "@wg/contract";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { booking, branch, customer, notification } from "../db/schema/index.js";
import { ringgit } from "../jobs/messages.js";
import { render } from "../messages/templates.js";
import type { Outbox } from "../messages/outbox.js";
import { mytIso } from "../time.js";

type Via = Pick<Db, "select" | "insert">;

// 12/12/2026 10:00, in MYT
export const dayAndTime = (at: Date) => {
  const [day, time] = mytIso(at).split("T") as [string, string];
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y} ${time.slice(0, 5)}`;
};

// what a message about a Booking says, in its Customer's message language
async function aboutBooking(via: Via, bookingId: string) {
  const [row] = await via
    .select({
      code: booking.code,
      start: sql<string>`lower(${booking.timeRange})`,
      readyAt: sql<string>`upper(${booking.timeRange})`,
      branchName: branch.name,
      customerId: customer.id,
      phone: customer.phone,
      language: customer.messageLanguage,
    })
    .from(booking)
    .innerJoin(branch, eq(branch.id, booking.branchId))
    .innerJoin(customer, eq(customer.id, booking.customerId))
    .where(eq(booking.id, bookingId));
  const names = row!.branchName as z.infer<typeof Translated>;
  return {
    ...row!,
    names,
    branch: names[row!.language] ?? names.en,
    start: new Date(row!.start),
    readyAt: new Date(row!.readyAt),
  };
}

// "Booking confirmed" by WhatsApp, in the Customer's message language, and on their bell
export async function sendBookingConfirmed(via: Via, outbox: Outbox, bookingId: string) {
  const about = await aboutBooking(via, bookingId);
  const { code, customerId, phone, language, start, readyAt } = about;
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: customerId,
      toAddress: phone,
      language,
      event: "booking.confirmed",
      body: render("bookingConfirmed", language, {
        code,
        branch: about.branch,
        start: dayAndTime(start),
        ready: dayAndTime(readyAt),
      }),
    },
    via,
  );
  await via.insert(notification).values({
    customerId,
    event: "booking.confirmed",
    params: { bookingId, code, branch: about.names, start: start.toISOString(), readyAt: readyAt.toISOString() },
  });
}

// the link to pay a staff-made Booking's Deposit online, by WhatsApp
export async function sendDepositLink(
  via: Via,
  outbox: Outbox,
  bookingId: string,
  due: { link: string; amountSen: number; minutes: number },
) {
  const about = await aboutBooking(via, bookingId);
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: about.customerId,
      toAddress: about.phone,
      language: about.language,
      event: "booking.deposit_link",
      body: render("depositLink", about.language, {
        amount: ringgit(due.amountSen),
        code: about.code,
        branch: about.branch,
        start: dayAndTime(about.start),
        link: due.link,
        minutes: String(due.minutes),
      }),
    },
    via,
  );
}
