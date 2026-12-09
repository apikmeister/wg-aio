import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import type { DueJob } from "../due/runner.js";
import { addDays, BUSINESS_TZ, mytAt, mytDay } from "../time.js";

export type SqlRunner = Pick<Db, "execute">;
export type RollupRow = { day: string; branchId: string | null; companyId: string; metric: string; value: number };

// the prefixed names end in a payment method, a Service code or a from->to Company pair
export const METRIC = {
  takings: "payments_sen:method:",
  refunds: "refunds_sen:method:",
  voids: "voids_sen:method:",
  replacements: "replacements_sen:method:",
  // goes in front of the payment names above when the payment has no Branch
  noBranch: "no_branch:",
  serviceRevenue: "revenue_sen:service:",
  crossCompanyPoints: "cross_company_points:",
  jobs: "jobs",
  bookings: "bookings",
  noShows: "no_shows",
  depositsKept: "deposits_kept_sen",
  depositsRefunded: "deposits_refunded_sen",
  pointsIssued: "points_issued",
  pointsSpent: "points_spent",
  pointsExpired: "points_expired",
  pointsClawed: "points_clawed",
  newCustomers: "new_customers",
  returningCustomers: "returning_customers",
  bayMinutesBooked: "bay_minutes_booked",
  bayMinutesOpen: "bay_minutes_open",
  carSales: "car_sales",
  carSalesSen: "car_sales_sen",
} as const;

const name = (metric: string) => sql`${metric}::text`;
const day = (at: SQL) => sql`(${at} AT TIME ZONE ${BUSINESS_TZ})::date`;

// refund rows are stored positive and come off the total
export const signedSen = sql`CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END`;

export const pointsFlow = {
  metric: sql`CASE m.type WHEN 'spend' THEN ${name(METRIC.pointsSpent)} WHEN 'expire' THEN ${name(METRIC.pointsExpired)}
    WHEN 'clawback' THEN ${name(METRIC.pointsClawed)} ELSE ${name(METRIC.pointsIssued)} END`,
  of: sql`points_movement m
    WHERE (m.type IN ('spend', 'expire', 'clawback') OR (m.type IN ('earn', 'adjust') AND m.points > 0))`,
};

// spent at one Company from another Company's Lots
export const crossCompanySpends = sql`points_movement m
  JOIN points_movement_lot ml ON ml.movement_id = m.id
  JOIN points_lot l ON l.id = ml.lot_id
  JOIN company lc ON lc.id = l.company_id
  JOIN company mc ON mc.id = m.company_id
  WHERE m.type = 'spend' AND l.company_id <> m.company_id`;

// each one yields (day, branch_id, company_id, metric, value) rows at Branch level, or with no Branch
function metrics(from: Date | null, to: Date): SQL[] {
  const within = (at: SQL) =>
    from ? sql`${at} >= ${from}::timestamptz AND ${at} < ${to}::timestamptz` : sql`${at} < ${to}::timestamptz`;
  // the overlap lets the GiST index on time_range find the Bookings
  const startsWithin = sql`b.time_range && tstzrange(${from}::timestamptz, ${to}::timestamptz)
    AND ${within(sql`lower(b.time_range)`)}`;
  const firstDay = from ? sql`(${from}::timestamptz AT TIME ZONE ${BUSINESS_TZ})::date` : sql`'-infinity'::date`;
  const lastDay = sql`(${to}::timestamptz AT TIME ZONE ${BUSINESS_TZ})::date - 1`;
  const automotives = sql`(SELECT id FROM company WHERE code = 'wg_automotives')`;

  return [
    sql`SELECT ${day(sql`p.paid_at`)}, p.branch_id, p.company_id,
       CASE WHEN p.branch_id IS NULL THEN ${name(METRIC.noBranch)} ELSE '' END || m.prefix || p.method, m.value
     FROM payment p
     CROSS JOIN LATERAL (VALUES
       (${name(METRIC.takings)}, CASE WHEN p.status = 'succeeded' THEN ${signedSen} END),
       (${name(METRIC.refunds)}, CASE WHEN p.status = 'succeeded' AND p.kind = 'refund' THEN p.amount_sen END),
       (${name(METRIC.voids)}, CASE WHEN p.status = 'voided' THEN p.amount_sen END),
       (${name(METRIC.replacements)},
         CASE WHEN p.status = 'succeeded' AND p.replaces_payment_id IS NOT NULL THEN p.amount_sen END)
     ) m (prefix, value)
     WHERE m.value IS NOT NULL AND ${within(sql`p.paid_at`)}`,

    // what was paid for a Job, shared across its agreed lines by list price; largest remainders get the odd sen
    sql`SELECT d, branch_id, company_id, ${name(METRIC.serviceRevenue)} || code,
       share + CASE WHEN rank <= paid - sum(share) OVER (PARTITION BY job_id) THEN 1 ELSE 0 END
     FROM (
       SELECT ${day(sql`j.collected_at`)} AS d, j.branch_id, br.company_id, s.code, j.id AS job_id, paid.sen AS paid,
         floor(l.price_sen::numeric * paid.sen / aw.total_sen) AS share,
         row_number() OVER (
           PARTITION BY j.id
           ORDER BY l.price_sen::numeric * paid.sen - floor(l.price_sen::numeric * paid.sen / aw.total_sen) * aw.total_sen DESC, l.id
         ) AS rank
       FROM job j
       JOIN branch br ON br.id = j.branch_id
       JOIN agreed_work aw ON aw.job_id = j.id AND aw.status = 'agreed'
         AND aw.version = (SELECT max(version) FROM agreed_work x WHERE x.job_id = j.id AND x.status = 'agreed')
       JOIN agreed_work_line l ON l.agreed_work_id = aw.id
       LEFT JOIN quotation_line ql ON ql.id = l.quotation_line_id
       JOIN service s ON s.id = COALESCE(l.service_id, ql.service_id)
       JOIN LATERAL (
         SELECT COALESCE(sum(${signedSen}), 0) AS sen
         FROM payment p
         WHERE p.status = 'succeeded' AND (p.job_id = j.id OR (j.booking_id IS NOT NULL AND p.booking_id = j.booking_id))
       ) paid ON true
       WHERE ${within(sql`j.collected_at`)} AND aw.total_sen > 0
     ) lines`,

    sql`SELECT ${day(sql`j.collected_at`)}, j.branch_id, br.company_id, ${name(METRIC.jobs)}, 1
     FROM job j JOIN branch br ON br.id = j.branch_id WHERE ${within(sql`j.collected_at`)}`,

    sql`SELECT ${day(sql`lower(b.time_range)`)}, b.branch_id, br.company_id, ${name(METRIC.bookings)}, 1
     FROM booking b JOIN branch br ON br.id = b.branch_id
     WHERE b.status IN ('confirmed', 'checked_in', 'no_show') AND ${startsWithin}`,

    sql`SELECT ${day(sql`lower(b.time_range)`)}, b.branch_id, br.company_id, ${name(METRIC.noShows)}, 1
     FROM booking b JOIN branch br ON br.id = b.branch_id WHERE b.status = 'no_show' AND ${startsWithin}`,

    sql`SELECT ${day(sql`lower(b.time_range)`)}, b.branch_id, br.company_id,
       CASE b.deposit_outcome WHEN 'kept' THEN ${name(METRIC.depositsKept)} ELSE ${name(METRIC.depositsRefunded)} END,
       p.amount_sen
     FROM booking b
     JOIN branch br ON br.id = b.branch_id
     JOIN payment p ON p.booking_id = b.id AND p.kind = 'deposit' AND p.status = 'succeeded'
     WHERE b.deposit_outcome IN ('kept', 'refunded') AND ${startsWithin}`,

    sql`SELECT ${day(sql`m.at`)}, m.branch_id, m.company_id, ${pointsFlow.metric}, abs(m.points)
     FROM ${pointsFlow.of} AND ${within(sql`m.at`)}`,

    // filed under the Company where the Points were spent
    sql`SELECT ${day(sql`m.at`)}, m.branch_id, m.company_id, ${name(METRIC.crossCompanyPoints)} || lc.code || '->' || mc.code,
       -ml.points
     FROM ${crossCompanySpends} AND ${within(sql`m.at`)}`,

    // each Customer once a month, on the day of their first Job collected that month; no Branch, as they may visit several
    sql`SELECT DISTINCT ON (j.customer_id, d) ${day(sql`j.collected_at`)} AS d, NULL::uuid, br.company_id,
       CASE WHEN c.first_job_collected_at < j.collected_at THEN ${name(METRIC.returningCustomers)}
         ELSE ${name(METRIC.newCustomers)} END,
       1
     FROM job j JOIN branch br ON br.id = j.branch_id JOIN customer c ON c.id = j.customer_id
     WHERE ${within(sql`j.collected_at`)} AND NOT EXISTS (
       SELECT 1 FROM job e
       WHERE e.customer_id = j.customer_id AND e.collected_at < j.collected_at
         AND e.collected_at >= date_trunc('month', j.collected_at AT TIME ZONE ${BUSINESS_TZ}) AT TIME ZONE ${BUSINESS_TZ}
     )
     ORDER BY j.customer_id, d, j.collected_at`,

    // only the open hours count, so a claim that runs overnight or over days is cut to each day it covers
    sql`SELECT d, branch_id, company_id, ${name(METRIC.bayMinutesBooked)}, round(extract(epoch FROM upper(open) - lower(open)) / 60)
     FROM (
       SELECT d::date AS d, ba.branch_id, br.company_id,
         bc.time_range * tstzrange((d::date + h.opens_at) AT TIME ZONE ${BUSINESS_TZ},
           (d::date + h.closes_at) AT TIME ZONE ${BUSINESS_TZ}) AS open
       FROM bay_claim bc
       JOIN bay ba ON ba.id = bc.bay_id
       JOIN branch br ON br.id = ba.branch_id
       CROSS JOIN LATERAL generate_series(${day(sql`lower(bc.time_range)`)}, ${day(sql`upper(bc.time_range)`)}, interval '1 day') d
       JOIN branch_hours h ON h.branch_id = br.id AND h.weekday = extract(dow FROM d) AND h.opens_at IS NOT NULL
       WHERE bc.time_range && tstzrange(${from}::timestamptz, ${to}::timestamptz)
         AND d::date BETWEEN ${firstDay} AND ${lastDay}
         AND NOT EXISTS (
           SELECT 1 FROM closed_date cd WHERE cd.date = d::date AND (cd.branch_id IS NULL OR cd.branch_id = br.id)
         )
     ) claimed
     WHERE NOT isempty(open)`,

    // no Job yet means nothing to roll up, so the series comes out empty
    sql`SELECT d::date, br.id, br.company_id, ${name(METRIC.bayMinutesOpen)},
       round(extract(epoch FROM h.closes_at - h.opens_at) / 60) * (SELECT count(*) FROM bay WHERE bay.branch_id = br.id AND bay.active)
     FROM generate_series(
       GREATEST(${firstDay}, COALESCE((SELECT ${day(sql`min(collected_at)`)} FROM job), ${lastDay} + 1)),
       ${lastDay}, interval '1 day') d
     CROSS JOIN branch br
     JOIN branch_hours h ON h.branch_id = br.id AND h.weekday = extract(dow FROM d) AND h.opens_at IS NOT NULL
     WHERE NOT EXISTS (
       SELECT 1 FROM closed_date cd WHERE cd.date = d::date AND (cd.branch_id IS NULL OR cd.branch_id = br.id)
     )`,

    // a sale counts on the day it was made, and its refunds come off on the day they were paid back
    sql`SELECT ${day(sql`cs.sold_at`)}, NULL::uuid, ${automotives}, m.metric, m.value
     FROM car_sale cs
     CROSS JOIN LATERAL (VALUES (${name(METRIC.carSales)}, 1), (${name(METRIC.carSalesSen)}, cs.net_sen)) m (metric, value)
     WHERE ${within(sql`cs.sold_at`)}`,

    sql`SELECT ${day(sql`p.paid_at`)}, NULL::uuid, p.company_id, ${name(METRIC.carSalesSen)}, -p.amount_sen
     FROM payment p
     WHERE p.car_sale_id IS NOT NULL AND p.kind = 'refund' AND p.status = 'succeeded' AND ${within(sql`p.paid_at`)}`,

    // a fully refunded sale stops counting on the day its last refund went out
    sql`SELECT ${day(sql`r.at`)}, NULL::uuid, ${automotives}, ${name(METRIC.carSales)}, -1
     FROM (
       SELECT max(p.paid_at) AS at
       FROM car_sale cs JOIN payment p ON p.car_sale_id = cs.id AND p.kind = 'refund' AND p.status = 'succeeded'
       WHERE cs.status = 'refunded'
       GROUP BY cs.id
     ) r
     WHERE ${within(sql`r.at`)}`,
  ];
}

// every metric for the MYT days in [from, to), per Branch and for all Branches; no `from` means from the start
function rollupsBetween(from: Date | null, to: Date) {
  const parts = metrics(from, to).map((m) => sql`(${m})`);
  return sql`WITH base (day, branch_id, company_id, metric, value) AS (${sql.join(parts, sql` UNION ALL `)})
    SELECT day, branch_id, company_id, metric, sum(value)::bigint AS value
    FROM base
    GROUP BY GROUPING SETS ((day, branch_id, company_id, metric), (day, company_id, metric))
    HAVING NOT (GROUPING(branch_id) = 0 AND branch_id IS NULL)`;
}

// the same numbers a finished day's rollup will hold, worked out live
export async function liveDay(db: SqlRunner, date: string): Promise<RollupRow[]> {
  const { rows } = await db.execute<{
    day: string;
    branch_id: string | null;
    company_id: string;
    metric: string;
    value: string;
  }>(
    sql`SELECT day::text, branch_id, company_id, metric, value
      FROM (${rollupsBetween(mytAt(date), mytAt(addDays(date, 1)))}) r`,
  );
  return rows.map((r) => ({
    day: r.day,
    branchId: r.branch_id,
    companyId: r.company_id,
    metric: r.metric,
    value: Number(r.value),
  }));
}

async function writeRollups(db: SqlRunner, from: string | null, to: string) {
  await db.execute(sql`INSERT INTO daily_rollup (day, branch_id, company_id, metric, value)
    ${rollupsBetween(from ? mytAt(from) : null, mytAt(to))}`);
}

// throws every rollup away and rolls up again every finished day before `today` (a MYT date)
export async function rebuildAllRollups(db: SqlRunner, today: string) {
  await db.execute(sql`DELETE FROM daily_rollup`);
  await writeRollups(db, null, today);
}

// writers take this first, so a day changed after it was rolled up can't cross the nightly rollup
const lockRollups = (tx: SqlRunner) => tx.execute(sql`LOCK TABLE daily_rollup IN EXCLUSIVE MODE`);

// rolls a finished day up again after a change to it, such as a late void; a day not yet rolled up is left alone
export async function rerollDay(tx: SqlRunner, day: string) {
  await lockRollups(tx);
  const { rows } = await tx.execute<{ rolled: boolean }>(
    sql`SELECT EXISTS (SELECT 1 FROM daily_rollup WHERE day >= ${day}::date) AS rolled`,
  );
  if (!rows[0]?.rolled) return;
  await tx.execute(sql`DELETE FROM daily_rollup WHERE day = ${day}::date`);
  await writeRollups(tx, day, addDays(day, 1));
}

// rolls up the finished days since the last one rolled up; run-due's lock keeps it to one at a time
export function rollUpFinishedDays(deps: { db: Db; clock: Clock }): DueJob {
  return {
    name: "daily rollups",
    async run() {
      const today = mytDay(await deps.clock.now());
      await deps.db.transaction(async (tx) => {
        await lockRollups(tx);
        const { rows } = await tx.execute<{ last: string | null }>(
          sql`SELECT max(day)::text AS last FROM daily_rollup`,
        );
        const from = rows[0]?.last ? addDays(rows[0].last, 1) : null;
        if (from && from >= today) return;
        await writeRollups(tx, from, today);
      });
    },
  };
}
