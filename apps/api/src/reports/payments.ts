import { sql } from "drizzle-orm";
import type { z } from "zod";
import { PAYMENT_METHODS } from "@wg/contract";
import type { PaymentsReport, VoidedPayment } from "@wg/contract";
import { branchRef } from "../club/branch-ref.js";
import type { Db } from "../db/client.js";
import { addDays, mytAt, mytIso } from "../time.js";
import { snapshot, summed, sumOf } from "./ranges.js";
import type { Summed } from "./ranges.js";
import { METRIC } from "./rollups.js";

type Report = z.infer<typeof PaymentsReport>;
type Sums = Report["totals"];
type Method = (typeof PAYMENT_METHODS)[number];
type SqlRunner = Pick<Db, "execute">;
export type BranchRow = { id: string; code: string; name: unknown };
export type Range = { from: string; to: string; today: string };

const PAYMENT_METRICS = [METRIC.takings, METRIC.refunds, METRIC.voids, METRIC.replacements];

const add = (a: Sums, b: Sums): Sums => ({
  paidSen: a.paidSen + b.paidSen,
  refundedSen: a.refundedSen + b.refundedSen,
  netSen: a.netSen + b.netSen,
  voidedSen: a.voidedSen + b.voidedSen,
  replacementSen: a.replacementSen + b.replacementSen,
});
const ZERO: Sums = { paidSen: 0, refundedSen: 0, netSen: 0, voidedSen: 0, replacementSen: 0 };

// the rollups keep takings net of refunds
function byMethod(rows: Summed[], prefix = "") {
  const methods = PAYMENT_METHODS.map((method: Method) => {
    const sum = (metric: string) => sumOf(rows, (r) => r.metric === prefix + metric + method);
    const netSen = sum(METRIC.takings);
    const refundedSen = sum(METRIC.refunds);
    return {
      method,
      paidSen: netSen + refundedSen,
      refundedSen,
      netSen,
      voidedSen: sum(METRIC.voids),
      replacementSen: sum(METRIC.replacements),
    };
  }).filter((m) => m.paidSen || m.refundedSen || m.voidedSen || m.replacementSen);
  return { methods, totals: methods.reduce<Sums>((t, m) => add(t, m), ZERO) };
}

export async function branchesFor(db: SqlRunner, branchId: string | undefined) {
  const { rows } = await db.execute<BranchRow>(
    branchId
      ? sql`SELECT id, code, name FROM branch WHERE id = ${branchId}`
      : sql`SELECT id, code, name FROM branch ORDER BY name->>'en', code`,
  );
  return rows;
}

type VoidRow = {
  id: string;
  branch_id: string;
  paid_at: string;
  method: Method;
  amount_sen: number;
  void_reason: string;
  job_code: string | null;
  voided_by: string | null;
  approved_by: string | null;
  r_id: string | null;
  r_paid_at: string | null;
  r_method: Method | null;
  r_amount_sen: number | null;
  r_status: "succeeded" | "voided" | null;
};

// voids are few, so they're listed from the payments themselves
async function voidsIn(db: SqlRunner, { from, to }: Range, branchId: string | undefined) {
  const { rows } = await db.execute<VoidRow>(
    sql`SELECT v.id, v.branch_id, v.paid_at, v.method, v.amount_sen, v.void_reason, j.code AS job_code,
        vb.staff_display_name AS voided_by, ap.staff_display_name AS approved_by,
        r.id AS r_id, r.paid_at AS r_paid_at, r.method AS r_method, r.amount_sen AS r_amount_sen, r.status AS r_status
      FROM payment v
      LEFT JOIN job j ON j.id = v.job_id
      LEFT JOIN login vb ON vb.id = v.void_by_login_id
      LEFT JOIN login ap ON ap.id = v.void_approver_login_id
      LEFT JOIN LATERAL (
        SELECT * FROM payment x WHERE x.replaces_payment_id = v.id ORDER BY x.paid_at, x.id LIMIT 1
      ) r ON true
      WHERE v.status = 'voided' AND ${branchId ? sql`v.branch_id = ${branchId}` : sql`v.branch_id IS NOT NULL`}
        AND v.paid_at >= ${mytAt(from)}::timestamptz AND v.paid_at < ${mytAt(addDays(to, 1))}::timestamptz
      ORDER BY v.paid_at, v.id`,
  );
  return rows.map((r) => ({
    branchId: r.branch_id,
    view: {
      jobCode: r.job_code,
      voided: {
        id: r.id,
        paidAt: mytIso(new Date(r.paid_at)),
        method: r.method,
        amountSen: r.amount_sen,
        reason: r.void_reason,
        voidedBy: r.voided_by,
        approvedBy: r.approved_by,
      },
      replacement: r.r_id
        ? {
            id: r.r_id,
            paidAt: mytIso(new Date(r.r_paid_at!)),
            method: r.r_method!,
            amountSen: r.r_amount_sen!,
            status: r.r_status!,
          }
        : null,
    } satisfies z.infer<typeof VoidedPayment>,
  }));
}

// a branchId of undefined means every Branch, plus the money with no Branch
export async function readPaymentsReport(db: Db, range: Range, branchId: string | undefined, now: Date) {
  return snapshot(db, async (tx): Promise<Report | null> => {
    const branches = await branchesFor(tx, branchId);
    if (branchId && !branches.length) return null;
    const { rows, live } = await summed(tx, range, [
      { scope: branchId ? { branchId } : "branches", prefixes: PAYMENT_METRICS },
      ...(branchId ? [] : [{ scope: "group" as const, prefixes: [METRIC.noBranch] }]),
    ]);
    const voids = await voidsIn(tx, range, branchId);

    const perBranch = branches.map((b) => ({
      branch: branchRef(b),
      ...byMethod(rows.filter((r) => r.branchId === b.id)),
      voids: voids.filter((v) => v.branchId === b.id).map((v) => v.view),
    }));
    return {
      from: range.from,
      to: range.to,
      asOf: mytIso(now),
      live,
      branches: perBranch,
      totals: perBranch.reduce<Sums>((t, b) => add(t, b.totals), ZERO),
      noBranch: branchId
        ? null
        : byMethod(
            rows.filter((r) => r.branchId === null),
            METRIC.noBranch,
          ),
    };
  });
}
