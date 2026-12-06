import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { booking, branch, customer } from "../db/schema/index.js";
import { render } from "../messages/templates.js";
import type { Outbox } from "../messages/outbox.js";
import { mytIso } from "../time.js";

// 12/12/2026 10:00, in MYT
const shown = (at: string) => {
  const [day, time] = mytIso(new Date(at)).split("T") as [string, string];
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y} ${time.slice(0, 5)}`;
};

// "Booking confirmed", in the Customer's message language
export async function sendBookingConfirmed(via: Pick<Db, "select" | "insert">, outbox: Outbox, bookingId: string) {
  const [row] = await via
    .select({
      code: booking.code,
      start: sql<string>`lower(${booking.timeRange})`,
      ready: sql<string>`upper(${booking.timeRange})`,
      branchName: branch.name,
      customerId: customer.id,
      phone: customer.phone,
      language: customer.messageLanguage,
    })
    .from(booking)
    .innerJoin(branch, eq(branch.id, booking.branchId))
    .innerJoin(customer, eq(customer.id, booking.customerId))
    .where(eq(booking.id, bookingId));
  const { code, start, ready, branchName, customerId, phone, language } = row!;
  const names = branchName as Partial<Record<string, string>> & { en: string };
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
        start: shown(start),
        ready: shown(ready),
      }),
    },
    via,
  );
}
