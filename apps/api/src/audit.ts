import { createHmac } from "node:crypto";
import { realNow as systemNow } from "./clock.js";
import type { Clock } from "./clock.js";
import type { Db } from "./db/client.js";
import { auditLog } from "./db/schema.js";

// before/after must never hold secrets or full phone numbers
export type AuditEntry = Pick<
  typeof auditLog.$inferInsert,
  | "action"
  | "actorLoginId"
  | "approverLoginId"
  | "branchId"
  | "customerId"
  | "targetType"
  | "targetId"
  | "before"
  | "after"
  | "reason"
>;

export type AuditWriter = { write(entry: AuditEntry, ctx: { clientIp?: string | undefined }): Promise<void> };

export function createAuditWriter(opts: { db: Db; clock: Clock; ipSalt: string; realNow?: () => Date }): AuditWriter {
  const realNow = opts.realNow ?? systemNow;
  const hashIp = (ip: string) => createHmac("sha256", opts.ipSalt).update(ip).digest("hex");

  return {
    async write(entry, ctx) {
      await opts.db.insert(auditLog).values({
        ...entry,
        ipHash: ctx.clientIp ? hashIp(ctx.clientIp) : null,
        realAt: realNow(),
        demoAt: await opts.clock.now(),
      });
    },
  };
}
