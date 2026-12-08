import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { booking, branch } from "../db/schema/index.js";
import { ringgit } from "../jobs/messages.js";
import { inLanguage, tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";
import { mytIso } from "../time.js";

type Via = Pick<Db, "select" | "insert">;

// 12/12/2026 10:00, in MYT
export const dayAndTime = (at: Date) => {
  const [day, time] = mytIso(at).split("T") as [string, string];
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y} ${time.slice(0, 5)}`;
};

// what a message about a Booking says
async function aboutBooking(via: Via, bookingId: string) {
  const [row] = await via
    .select({
      code: booking.code,
      start: sql<string>`lower(${booking.timeRange})`,
      readyAt: sql<string>`upper(${booking.timeRange})`,
      names: branch.name,
      customerId: booking.customerId,
    })
    .from(booking)
    .innerJoin(branch, eq(branch.id, booking.branchId))
    .where(eq(booking.id, bookingId));
  return { ...row!, start: new Date(row!.start), readyAt: new Date(row!.readyAt) };
}

// "Booking confirmed" by WhatsApp, in the Customer's message language, and on their bell
export async function sendBookingConfirmed(via: Via, outbox: Outbox, bookingId: string) {
  const { code, customerId, names, start, readyAt } = await aboutBooking(via, bookingId);
  await tellCustomer(via, outbox, customerId, {
    event: "booking.confirmed",
    template: "bookingConfirmed",
    values: (language) => ({
      code,
      branch: inLanguage(names, language),
      start: dayAndTime(start),
      ready: dayAndTime(readyAt),
    }),
    params: { bookingId, code, branch: names, start: start.toISOString(), readyAt: readyAt.toISOString() },
  });
}

// the link to pay a staff-made Booking's Deposit online, by WhatsApp
export async function sendDepositLink(
  via: Via,
  outbox: Outbox,
  bookingId: string,
  due: { link: string; amountSen: number; minutes: number },
) {
  const { code, customerId, names, start } = await aboutBooking(via, bookingId);
  await tellCustomer(via, outbox, customerId, {
    event: "booking.deposit_link",
    template: "depositLink",
    values: (language) => ({
      amount: ringgit(due.amountSen),
      code,
      branch: inLanguage(names, language),
      start: dayAndTime(start),
      link: due.link,
      minutes: String(due.minutes),
    }),
  });
}
