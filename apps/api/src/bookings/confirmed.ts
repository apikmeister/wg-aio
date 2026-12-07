import type { Translated } from "@wg/contract";
import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { booking, branch, customer, notification } from "../db/schema/index.js";
import { render } from "../messages/templates.js";
import type { Outbox } from "../messages/outbox.js";
import { mytIso } from "../time.js";

// 12/12/2026 10:00, in MYT
export const dayAndTime = (at: Date) => {
  const [day, time] = mytIso(at).split("T") as [string, string];
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y} ${time.slice(0, 5)}`;
};

// "Booking confirmed" by WhatsApp, in the Customer's message language, and on their bell
export async function sendBookingConfirmed(via: Pick<Db, "select" | "insert">, outbox: Outbox, bookingId: string) {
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
  const { code, branchName, customerId, phone, language } = row!;
  const names = branchName as z.infer<typeof Translated>;
  const start = new Date(row!.start);
  const readyAt = new Date(row!.readyAt);
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: customerId,
      toAddress: phone,
      language,
      event: "booking.confirmed",
      body: render("bookingConfirmed", language, {
        code,
        branch: names[language] ?? names.en,
        start: dayAndTime(start),
        ready: dayAndTime(readyAt),
      }),
    },
    via,
  );
  await via.insert(notification).values({
    customerId,
    event: "booking.confirmed",
    params: { bookingId, code, branch: names, start: start.toISOString(), readyAt: readyAt.toISOString() },
  });
}
