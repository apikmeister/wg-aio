import { sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { addDays } from "../time.js";
import { liveDay } from "./rollups.js";
import type { SqlRunner } from "./rollups.js";
import type { Row } from "./sums.js";

// MYT days from..to, both included, and today on the Demo Clock
export type Range = { from: string; to: string; today: string };

// one Branch, every Branch one by one, or the group as a whole (the rollups' rows with no Branch)
export type Scope = { branchId: string } | "branches" | "group";
export type Wanted = { scope: Scope; prefixes: readonly string[] };

export type Summed = Row & { month: string };

const inScope = (scope: Scope, branchId: string | null) =>
  scope === "group" ? branchId === null : scope === "branches" ? branchId !== null : branchId === scope.branchId;

const scopeSql = (scope: Scope) =>
  scope === "group"
    ? sql`branch_id IS NULL`
    : scope === "branches"
      ? sql`branch_id IS NOT NULL`
      : sql`branch_id = ${scope.branchId}`;

const pickSql = ({ scope, prefixes }: Wanted) =>
  sql`(${scopeSql(scope)} AND (${sql.join(
    prefixes.map((p) => sql`starts_with(metric, ${p})`),
    sql` OR `,
  )}))`;

const picked = (picks: Wanted[], r: { branchId: string | null; metric: string }) =>
  picks.some((p) => inScope(p.scope, r.branchId) && p.prefixes.some((prefix) => r.metric.startsWith(prefix)));

// the picked metrics summed per month over the range: finished days from the rollups, today live
export async function summed(db: SqlRunner, range: Range, picks: Wanted[]): Promise<{ rows: Summed[]; live: boolean }> {
  const { from, to, today } = range;
  const lastPast = to < today ? to : addDays(today, -1);
  const rows: Summed[] = [];
  if (from <= lastPast) {
    const past = await db.execute<{ month: string; branch_id: string | null; metric: string; value: string }>(
      sql`SELECT to_char(day, 'YYYY-MM') AS month, branch_id, metric, sum(value) AS value
        FROM daily_rollup
        WHERE day >= ${from}::date AND day <= ${lastPast}::date AND (${sql.join(picks.map(pickSql), sql` OR `)})
        GROUP BY 1, 2, 3`,
    );
    rows.push(
      ...past.rows.map((r) => ({ month: r.month, branchId: r.branch_id, metric: r.metric, value: Number(r.value) })),
    );
  }
  const live = from <= today && today <= to;
  if (live) {
    const month = today.slice(0, 7);
    for (const { branchId, metric, value } of await liveDay(db, today)) {
      if (picked(picks, { branchId, metric })) rows.push({ branchId, metric, value, month });
    }
  }
  return { rows, live };
}

// read in one snapshot, so the rollups and today agree with each other
export const snapshot = <T>(db: Db, work: (tx: SqlRunner) => Promise<T>) =>
  db.transaction(work, { isolationLevel: "repeatable read", accessMode: "read only" });
