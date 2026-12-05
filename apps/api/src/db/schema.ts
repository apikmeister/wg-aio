import { sql } from "drizzle-orm";
import { bigint, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const demoState = pgTable(
  "demo_state",
  {
    id: integer().primaryKey().default(1),
    clockOffsetMs: bigint({ mode: "number" }).notNull().default(0),
    seededAt: timestamp({ withTimezone: true }),
  },
  (t) => [check("demo_state_single_row", sql`${t.id} = 1`)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    action: text().notNull(),
    actorLoginId: uuid(),
    approverLoginId: uuid(),
    branchId: uuid(),
    customerId: uuid(),
    targetType: text(),
    targetId: uuid(),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    ipHash: text(),
    realAt: timestamp({ withTimezone: true }).notNull(),
    demoAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    index().on(t.demoAt.desc()),
    index().on(t.actorLoginId, t.demoAt),
    index().on(t.customerId, t.demoAt),
    index().on(t.action, t.demoAt),
    index().on(t.branchId, t.demoAt),
  ],
);
