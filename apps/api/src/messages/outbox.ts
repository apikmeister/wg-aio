import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { devInboxMessage } from "../db/schema/index.js";

export type OutgoingMessage = Omit<typeof devInboxMessage.$inferInsert, "id" | "sentAt" | "createdAt">;

export type LinkChannel = "email" | "whatsapp";

// a Login with an email is written to; one without is messaged on its phone
export const linkChannel = (email: string | null | undefined): LinkChannel => (email ? "email" : "whatsapp");

// given a transaction, the message commits or rolls back with it
// send gives back when it went, on the Demo Clock
export type Outbox = { send(message: OutgoingMessage, via?: Pick<Db, "insert" | "select">): Promise<Date> };

// nothing is really sent yet: every message lands in the Dev Inbox
export function createOutbox(opts: { db: Db; clock: Clock }): Outbox {
  return {
    async send(message, via = opts.db) {
      const sentAt = await opts.clock.now(via);
      await via.insert(devInboxMessage).values({ ...message, sentAt });
      return sentAt;
    },
  };
}
