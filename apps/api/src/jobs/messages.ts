import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { customer, notification } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";

// 38000 -> RM380.00, 105000 -> RM1,050.00
export const ringgit = (sen: number) => `RM${(sen / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

type Change = {
  job: { id: string; code: string; customerId: string };
  version: number;
  totalSen: number;
  bookedTotalSen: number;
  // set when the Customer has to approve
  link?: string;
};

// "Agreed Work changed" by WhatsApp in the Customer's language, and on their bell
export async function sendAgreedWorkChanged(via: Pick<Db, "select" | "insert">, outbox: Outbox, change: Change) {
  const { job, version, totalSen, bookedTotalSen, link } = change;
  const [to] = await via
    .select({ phone: customer.phone, language: customer.messageLanguage })
    .from(customer)
    .where(eq(customer.id, job.customerId));
  const event = link ? "agreed_work.approve" : "agreed_work.changed";
  const values = { code: job.code, total: ringgit(totalSen), booked: ringgit(bookedTotalSen), link: link ?? "" };
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: job.customerId,
      toAddress: to!.phone,
      language: to!.language,
      event,
      body: render(link ? "agreedWorkApprove" : "agreedWorkChanged", to!.language, values),
    },
    via,
  );
  await via.insert(notification).values({
    customerId: job.customerId,
    event,
    params: { jobId: job.id, code: job.code, version, totalSen, bookedTotalSen },
  });
}
