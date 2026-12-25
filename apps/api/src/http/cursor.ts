import type { Context } from "hono";
import { sql } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";
import { problem } from "./problem.js";

// a page ends at a time, to the microsecond, and a row id
export const micros = (col: AnyColumn | SQL) => sql<string>`(extract(epoch FROM ${col}) * 1000000)::bigint::text`;

export const encodeCursor = (at: string, id: string | number) => Buffer.from(`${at}:${id}`).toString("base64url");

export function decodeCursor(cursor: string, id: RegExp) {
  const m = /^(\d{1,17}):(.{1,40})$/.exec(Buffer.from(cursor, "base64url").toString());
  return m && id.test(m[2]!) ? { micros: m[1]!, id: m[2]! } : undefined;
}

export const badCursor = (c: Context) =>
  problem(c, 400, "validation", { errors: [{ path: "cursor", message: "Not a cursor from this list" }] });

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type After = { micros: string; id: string } | undefined;

// the rows past the cursor in a list ordered by (time, id) descending; the time goes back to a
// timestamptz exact to the microsecond, so a (time, id) index can seek straight to it
export const olderThan = (time: AnyColumn | SQL, id: AnyColumn, after: After) =>
  after
    ? sql`(${time}, ${id}) < ((timestamptz 'epoch' + ${after.micros}::bigint * interval '1 microsecond'), ${after.id}::uuid)`
    : undefined;

// rows were read with limit size + 1, so one over means there's another page
export function pageOf<R>(rows: R[], size: number, key: (r: R) => [string, string]) {
  const page = rows.slice(0, size);
  const last = page.at(-1);
  return { page, nextCursor: rows.length > size && last ? encodeCursor(...key(last)) : null };
}
