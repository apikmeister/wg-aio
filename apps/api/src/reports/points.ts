import { sql } from "drizzle-orm";
import type { z } from "zod";
import type {
  CompanyRef,
  CrossCompanyReport,
  PointsDebtReport,
  PointsLiabilityReport,
  PointsMonthlyReport,
} from "@wg/contract";
import type { Db } from "../db/client.js";
import { SEN_PER_POINT } from "../points.js";
import { mytIso } from "../time.js";
import type { Range } from "./payments.js";
import { snapshot, summed, sumOf } from "./ranges.js";
import { METRIC } from "./rollups.js";

type SqlRunner = Pick<Db, "execute">;
type Company = z.infer<typeof CompanyRef>;

const companies = async (db: SqlRunner) =>
  (await db.execute<Company>(sql`SELECT id, code, display_name AS name FROM company ORDER BY code`)).rows;

// Points spent at one Company from another Company's Lots, filed under where they were spent
export function readCrossCompany(db: Db, range: Range, now: Date) {
  return snapshot(db, async (tx): Promise<z.infer<typeof CrossCompanyReport>> => {
    const all = await companies(tx);
    const { rows, live } = await summed(tx, range, [{ scope: "group", prefixes: [METRIC.crossCompanyPoints] }]);
    const flows = all.flatMap((from) =>
      all
        .filter((to) => to.id !== from.id)
        .map((to) => {
          const points = sumOf(rows, (r) => r.metric === `${METRIC.crossCompanyPoints}${from.code}->${to.code}`);
          return { from, to, points, sen: points * SEN_PER_POINT };
        }),
    );
    return { from: range.from, to: range.to, asOf: mytIso(now), live, flows };
  });
}

// yyyy-mm months from..to, both included
function monthsBetween(from: string, to: string) {
  const [y, m] = from.split("-").map(Number) as [number, number];
  const months: string[] = [];
  for (let i = 0; ; i++) {
    const month = new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7);
    if (month > to) return months;
    months.push(month);
  }
}

export const lastDayOf = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export function readPointsMonthly(db: Db, months: { from: string; to: string }, today: string, now: Date) {
  return snapshot(db, async (tx): Promise<z.infer<typeof PointsMonthlyReport>> => {
    const range = { from: `${months.from}-01`, to: lastDayOf(months.to), today };
    const { rows, live } = await summed(tx, range, [
      {
        scope: "group",
        prefixes: [METRIC.pointsIssued, METRIC.pointsSpent, METRIC.pointsExpired, METRIC.pointsClawed],
      },
    ]);
    const flows = (keep: (month: string) => boolean) => {
      const sum = (metric: string) => sumOf(rows, (r) => keep(r.month) && r.metric === metric);
      return {
        issued: sum(METRIC.pointsIssued),
        spent: sum(METRIC.pointsSpent),
        expired: sum(METRIC.pointsExpired),
        clawedBack: sum(METRIC.pointsClawed),
      };
    };
    return {
      from: months.from,
      to: months.to,
      asOf: mytIso(now),
      live,
      months: monthsBetween(months.from, months.to).map((month) => ({ month, ...flows((m) => m === month) })),
      totals: flows(() => true),
    };
  });
}

// unspent Points in each Company's Lots, at RM0.05 a Point
export function readPointsLiability(db: Db, now: Date) {
  return snapshot(db, async (tx): Promise<z.infer<typeof PointsLiabilityReport>> => {
    const all = await companies(tx);
    const { rows } = await tx.execute<{ company_id: string; points: string }>(
      sql`SELECT company_id, sum(remaining) AS points FROM points_lot WHERE status <> 'closed' GROUP BY company_id`,
    );
    const owed = all.map((company) => {
      const points = Number(rows.find((r) => r.company_id === company.id)?.points ?? 0);
      return { company, points, sen: points * SEN_PER_POINT };
    });
    const points = owed.reduce((s, c) => s + c.points, 0);
    return { asOf: mytIso(now), companies: owed, totals: { points, sen: points * SEN_PER_POINT } };
  });
}

export async function readPointsDebt(db: Db, now: Date): Promise<z.infer<typeof PointsDebtReport>> {
  const { rows } = await db.execute<{ customers: number; points: string }>(
    sql`SELECT count(*)::int AS customers, COALESCE(sum(-points_balance), 0) AS points
      FROM customer WHERE points_balance < 0 AND merged_into_id IS NULL`,
  );
  const points = Number(rows[0]?.points ?? 0);
  return { asOf: mytIso(now), customers: rows[0]?.customers ?? 0, points, sen: points * SEN_PER_POINT };
}
