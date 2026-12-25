import { createHmac } from "node:crypto";
import type { Clock } from "./clock.js";
import type { Db } from "./db/client.js";
import { auditLog } from "./db/schema/index.js";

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

// given a transaction, the entry commits or rolls back with it
export type AuditWriter = {
  write(entry: AuditEntry, ctx: { clientIp?: string | undefined }, via?: Pick<Db, "insert" | "select">): Promise<void>;
};

export function createAuditWriter(opts: { db: Db; clock: Clock; ipSalt: string }): AuditWriter {
  const hashIp = (ip: string) => createHmac("sha256", opts.ipSalt).update(ip).digest("hex");

  return {
    async write(entry, ctx, via = opts.db) {
      await via.insert(auditLog).values({
        ...entry,
        ipHash: ctx.clientIp ? hashIp(ctx.clientIp) : null,
        realAt: opts.clock.realNow(),
        demoAt: await opts.clock.now(via),
      });
    },
  };
}
