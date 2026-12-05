import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { created, id, timestamps } from "./columns.js";
import { language, messageChannel } from "./enums.js";
import { customer } from "./people.js";

export const demoState = pgTable(
  "demo_state",
  {
    id: integer().primaryKey().default(1),
    clockOffsetMs: bigint({ mode: "number" }).notNull().default(0),
    seededAt: timestamp({ withTimezone: true }),
    ...timestamps,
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

export const notification = pgTable(
  "notification",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    event: text().notNull(),
    // rendered in the reader's language
    params: jsonb().notNull(),
    readAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index().on(t.customerId)],
);

export const devInboxMessage = pgTable(
  "dev_inbox_message",
  {
    id: id(),
    channel: messageChannel().notNull(),
    toCustomerId: uuid(),
    toLoginId: uuid(),
    // always fake
    toAddress: text().notNull(),
    language: language().notNull(),
    event: text().notNull(),
    body: text().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull(),
    ...created,
  },
  (t) => [index().on(t.sentAt.desc()), index().on(t.toCustomerId, t.sentAt.desc())],
);

// branch_id null = every Branch, so the key is a unique that treats nulls as equal
export const dailyRollup = pgTable(
  "daily_rollup",
  {
    day: date().notNull(),
    branchId: uuid(),
    companyId: uuid().notNull(),
    metric: text().notNull(),
    value: bigint({ mode: "number" }).notNull(),
    ...timestamps,
  },
  (t) => [unique("daily_rollup_key").on(t.day, t.branchId, t.companyId, t.metric).nullsNotDistinct()],
);

export const setting = pgTable("setting", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedByLoginId: uuid(),
  ...timestamps,
});
