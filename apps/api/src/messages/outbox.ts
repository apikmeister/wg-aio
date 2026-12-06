import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { devInboxMessage } from "../db/schema/index.js";

export type OutgoingMessage = Omit<typeof devInboxMessage.$inferInsert, "id" | "sentAt" | "createdAt">;

export type Outbox = { send(message: OutgoingMessage): Promise<void> };

// nothing is really sent yet: every message lands in the Dev Inbox
export function createOutbox(opts: { db: Db; clock: Clock }): Outbox {
  return {
    async send(message) {
      await opts.db.insert(devInboxMessage).values({ ...message, sentAt: await opts.clock.now() });
    },
  };
}
