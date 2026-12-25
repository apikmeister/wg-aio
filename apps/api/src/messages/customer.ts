import { eq } from "drizzle-orm";
import type { Language, Translated } from "@wg/contract";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { customer, notification } from "../db/schema/index.js";
import type { Outbox } from "./outbox.js";
import { render } from "./templates.js";
import type { TemplateName } from "./templates.js";

type Values = Record<string, string>;
type Tell = {
  event: string;
  template: TemplateName;
  values: Values | ((language: Language) => Values);
  // what the bell shows; left out, nothing goes on the bell
  params?: Record<string, unknown>;
};

// a name kept in every language, in the one asked for
export const inLanguage = (names: unknown, language: Language) => {
  const all = names as z.infer<typeof Translated>;
  return all[language] ?? all.en;
};

// a WhatsApp in the Customer's message language, and the same on their bell
export async function tellCustomer(
  via: Pick<Db, "select" | "insert">,
  outbox: Outbox,
  customerId: string,
  { event, template, values, params }: Tell,
) {
  const [to] = await via
    .select({ phone: customer.phone, language: customer.messageLanguage })
    .from(customer)
    .where(eq(customer.id, customerId));
  const { phone, language } = to!;
  const sentAt = await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: customerId,
      toAddress: phone,
      language,
      event,
      body: render(template, language, typeof values === "function" ? values(language) : values),
    },
    via,
  );
  // the bell shows the same time as the message
  if (params) await via.insert(notification).values({ customerId, event, params, createdAt: sentAt });
}
