import { sql } from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";
import { check, customType, timestamp, uuid } from "drizzle-orm/pg-core";
import { v7 } from "uuid";

export const id = () =>
  uuid()
    .primaryKey()
    .$defaultFn(() => v7());

export const tstz = () => timestamp({ withTimezone: true });

// created_at is real time; business times come from the Demo Clock
export const created = { createdAt: tstz().notNull().defaultNow() };
export const timestamps = {
  ...created,
  updatedAt: tstz()
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
};

export const tstzrange = customType<{ data: string }>({ dataType: () => "tstzrange" });
export const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const boundedRange = (name: string, col: AnyColumn) =>
  check(name, sql`NOT isempty(${col}) AND NOT lower_inf(${col}) AND NOT upper_inf(${col})`);

export const e164 = (name: string, col: AnyColumn) => check(name, sql`${col} ~ '^\\+[1-9][0-9]{7,14}$'`);
export const notNegative = (name: string, col: AnyColumn) => check(name, sql`${col} >= 0`);
export const positive = (name: string, col: AnyColumn) => check(name, sql`${col} > 0`);
// Points are spent in steps of 20, at least 100
export const spendSteps = (col: AnyColumn) => sql`${col} >= 100 AND ${col} % 20 = 0`;
