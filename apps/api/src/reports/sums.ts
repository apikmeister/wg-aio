import { sql } from "drizzle-orm";
import { PAYMENT_METHODS } from "@wg/contract";
import { METRIC } from "./rollups.js";
import type { RollupRow, SqlRunner } from "./rollups.js";

// what the dashboard and the Reports sum their rollup rows from
export type Row = Pick<RollupRow, "branchId" | "metric" | "value"> & { month?: string };

export const total = (rows: Row[], keep: (r: Row) => boolean) => rows.filter(keep).reduce((s, r) => s + r.value, 0);

// by payment method, only those with any money; sen is net of refunds and leaves voided payments out
export function takingsOf(rows: Row[], prefix = "") {
  return PAYMENT_METHODS.map((method) => {
    const sum = (metric: string) => total(rows, (r) => r.metric === prefix + metric + method);
    return {
      method,
      sen: sum(METRIC.takings),
      paidSen: sum(METRIC.takings) + sum(METRIC.refunds),
      refundedSen: sum(METRIC.refunds),
      voidedSen: sum(METRIC.voids),
      replacementSen: sum(METRIC.replacements),
    };
  }).filter((t) => t.sen || t.refundedSen || t.voidedSen || t.replacementSen);
}

export const netOf = (takings: { sen: number }[]) => takings.reduce((s, t) => s + t.sen, 0);

// revenue by Service, biggest first
export function servicesOf(rows: Row[]) {
  const services = new Map<string, number>();
  for (const r of rows.filter((r) => r.metric.startsWith(METRIC.serviceRevenue))) {
    const code = r.metric.slice(METRIC.serviceRevenue.length);
    services.set(code, (services.get(code) ?? 0) + r.value);
  }
  return [...services]
    .map(([code, sen]) => ({ code, sen }))
    .sort((a, b) => b.sen - a.sen || (a.code < b.code ? -1 : 1));
}

// Points flows for the whole group, from the rows with no Branch
export function pointsFlowsOf(rows: Row[]) {
  const sum = (metric: string) => total(rows, (r) => r.branchId === null && r.metric === metric);
  return {
    issued: sum(METRIC.pointsIssued),
    spent: sum(METRIC.pointsSpent),
    expired: sum(METRIC.pointsExpired),
    clawedBack: sum(METRIC.pointsClawed),
  };
}

// unspent Points in each Company's Lots, by Company id
export async function unspentPoints(db: SqlRunner) {
  const { rows } = await db.execute<{ company_id: string; points: string }>(
    sql`SELECT company_id, sum(remaining) AS points FROM points_lot WHERE status <> 'closed' GROUP BY company_id`,
  );
  return new Map(rows.map((r) => [r.company_id, Number(r.points)]));
}
