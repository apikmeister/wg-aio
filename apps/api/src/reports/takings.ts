import { sql } from "drizzle-orm";
import type { z } from "zod";
import { COUNTER_METHODS, ONLINE_METHODS } from "@wg/contract";
import type { Takings, TakingsPayment } from "@wg/contract";
import { branchRef } from "../club/branch-ref.js";
import { addDays, mytAt, mytIso } from "../time.js";
import { signedSen } from "./rollups.js";
import type { SqlRunner } from "./rollups.js";

type Payment = z.infer<typeof TakingsPayment>;
type Sums = z.infer<typeof Takings>["totals"];

const LINES = [
  ...COUNTER_METHODS.map((method) => ({ channel: "counter" as const, method })),
  ...ONLINE_METHODS.map((method) => ({ channel: "online" as const, method })),
];

function sums(payments: Payment[]): Sums {
  const standing = payments.filter((p) => p.status === "succeeded");
  const add = (list: Payment[]) => list.reduce((s, p) => s + p.amountSen, 0);
  const paidSen = add(standing.filter((p) => p.kind !== "refund"));
  const refundedSen = add(standing.filter((p) => p.kind === "refund"));
  return {
    paidSen,
    refundedSen,
    voidedSen: add(payments.filter((p) => p.status === "voided")),
    netSen: payments.reduce((s, p) => s + p.netSen, 0),
  };
}

// one Branch's payments on one MYT day, read live
export async function readTakings(
  db: SqlRunner,
  branchId: string,
  date: string,
  now: Date,
): Promise<z.infer<typeof Takings> | null> {
  const { rows: branches } = await db.execute<{ id: string; code: string; name: unknown }>(
    sql`SELECT id, code, name FROM branch WHERE id = ${branchId}`,
  );
  const branch = branches[0];
  if (!branch) return null;

  const { rows } = await db.execute<{
    id: string;
    paid_at: string;
    kind: Payment["kind"];
    channel: Payment["channel"];
    method: Payment["method"];
    amount_sen: number;
    net_sen: number;
    status: Payment["status"];
    job_code: string | null;
    booking_code: string | null;
    void_reason: string | null;
    replaces_payment_id: string | null;
    replaced_by: string | null;
    refunds_payment_id: string | null;
  }>(
    sql`SELECT p.id, p.paid_at, p.kind, p.channel, p.method, p.amount_sen, p.status,
        CASE WHEN p.status = 'succeeded' THEN ${signedSen} ELSE 0 END::int AS net_sen,
        j.code AS job_code, b.code AS booking_code, p.void_reason, p.replaces_payment_id,
        (SELECT r.id FROM payment r WHERE r.replaces_payment_id = p.id ORDER BY r.paid_at, r.id LIMIT 1) AS replaced_by,
        p.refunds_payment_id
      FROM payment p
      LEFT JOIN job j ON j.id = p.job_id
      LEFT JOIN booking b ON b.id = p.booking_id
      WHERE p.branch_id = ${branchId}
        AND p.paid_at >= ${mytAt(date)}::timestamptz AND p.paid_at < ${mytAt(addDays(date, 1))}::timestamptz
      ORDER BY p.paid_at, p.id`,
  );

  const payments: Payment[] = rows.map((r) => ({
    id: r.id,
    paidAt: mytIso(new Date(r.paid_at)),
    kind: r.kind,
    channel: r.channel,
    method: r.method,
    amountSen: r.amount_sen,
    status: r.status,
    netSen: r.net_sen,
    jobCode: r.job_code,
    bookingCode: r.booking_code,
    voidReason: r.void_reason,
    replacesPaymentId: r.replaces_payment_id,
    replacedByPaymentId: r.replaced_by,
    refundsPaymentId: r.refunds_payment_id,
  }));

  return {
    branch: branchRef(branch),
    date,
    asOf: mytIso(now),
    lines: LINES.map((line) => ({
      ...line,
      ...sums(payments.filter((p) => p.channel === line.channel && p.method === line.method)),
    })),
    payments,
    totals: sums(payments),
  };
}
