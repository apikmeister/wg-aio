import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import type { DueJob } from "../due/runner.js";
import { BUSINESS_TZ, DAY, mytAt, mytDay } from "../time.js";

type Exec = Pick<Db, "execute">;
export type RollupRow = { day: string; branchId: string | null; companyId: string; metric: string; value: number };

const day = (col: string) => sql.raw(`((${col}) AT TIME ZONE '${BUSINESS_TZ}')::date`);

// each one yields (day, branch_id, company_id, metric, value) rows at Branch level, or with no Branch
function metrics(from: Date | null, to: Date): SQL[] {
  const within = (col: string) =>
    from
      ? sql`${sql.raw(col)} >= ${from}::timestamptz AND ${sql.raw(col)} < ${to}::timestamptz`
      : sql`${sql.raw(col)} < ${to}::timestamptz`;
  const firstDay = from ? sql`(${from}::timestamptz AT TIME ZONE ${BUSINESS_TZ})::date` : sql`'-infinity'::date`;
  const lastDay = sql`(${to}::timestamptz AT TIME ZONE ${BUSINESS_TZ})::date - 1`;

  return [
    sql`SELECT ${day("p.paid_at")}, p.branch_id, p.company_id, 'payments_sen:method:' || p.method,
       CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END
     FROM payment p WHERE p.status = 'succeeded' AND ${within("p.paid_at")}`,

    // what was paid for a Job, shared across its agreed lines by list price; largest remainders get the odd sen
    sql`SELECT d, branch_id, company_id, 'revenue_sen:service:' || code,
       share + CASE WHEN rank <= paid - sum(share) OVER (PARTITION BY job_id) THEN 1 ELSE 0 END
     FROM (
       SELECT ${day("j.collected_at")} AS d, j.branch_id, br.company_id, s.code, j.id AS job_id, paid.sen AS paid,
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
         SELECT COALESCE(sum(CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END), 0) AS sen
         FROM payment p
         WHERE p.status = 'succeeded' AND (p.job_id = j.id OR (j.booking_id IS NOT NULL AND p.booking_id = j.booking_id))
       ) paid ON true
       WHERE ${within("j.collected_at")} AND aw.total_sen > 0
     ) lines`,

    sql`SELECT ${day("j.collected_at")}, j.branch_id, br.company_id, 'jobs', 1
     FROM job j JOIN branch br ON br.id = j.branch_id WHERE ${within("j.collected_at")}`,

    sql`SELECT ${day("lower(b.time_range)")}, b.branch_id, br.company_id, 'bookings', 1
     FROM booking b JOIN branch br ON br.id = b.branch_id
     WHERE b.status IN ('confirmed', 'checked_in', 'no_show') AND ${within("lower(b.time_range)")}`,

    sql`SELECT ${day("lower(b.time_range)")}, b.branch_id, br.company_id, 'no_shows', 1
     FROM booking b JOIN branch br ON br.id = b.branch_id WHERE b.status = 'no_show' AND ${within("lower(b.time_range)")}`,

    sql`SELECT ${day("lower(b.time_range)")}, b.branch_id, br.company_id, 'deposits_' || b.deposit_outcome || '_sen', p.amount_sen
     FROM booking b
     JOIN branch br ON br.id = b.branch_id
     JOIN payment p ON p.booking_id = b.id AND p.kind = 'deposit' AND p.status = 'succeeded'
     WHERE b.deposit_outcome IN ('kept', 'refunded') AND ${within("lower(b.time_range)")}`,

    sql`SELECT ${day("m.at")}, m.branch_id, m.company_id,
       CASE m.type WHEN 'spend' THEN 'points_spent' WHEN 'expire' THEN 'points_expired'
         WHEN 'clawback' THEN 'points_clawed' ELSE 'points_issued' END,
       abs(m.points)
     FROM points_movement m
     WHERE (m.type IN ('spend', 'expire', 'clawback') OR (m.type IN ('earn', 'adjust') AND m.points > 0))
       AND ${within("m.at")}`,

    // spent at one Company from another Company's Lots, filed under where it was spent
    sql`SELECT ${day("m.at")}, m.branch_id, m.company_id, 'cross_company_points:' || lc.code || '->' || mc.code, -ml.points
     FROM points_movement m
     JOIN points_movement_lot ml ON ml.movement_id = m.id
     JOIN points_lot l ON l.id = ml.lot_id
     JOIN company lc ON lc.id = l.company_id
     JOIN company mc ON mc.id = m.company_id
     WHERE m.type = 'spend' AND l.company_id <> m.company_id AND ${within("m.at")}`,

    sql`SELECT DISTINCT ON (d, j.branch_id, j.customer_id) ${day("j.collected_at")} AS d, j.branch_id, br.company_id,
       CASE WHEN c.first_job_collected_at = j.collected_at THEN 'new_customers' ELSE 'returning_customers' END, 1
     FROM job j JOIN branch br ON br.id = j.branch_id JOIN customer c ON c.id = j.customer_id
     WHERE ${within("j.collected_at")}
     ORDER BY d, j.branch_id, j.customer_id, j.collected_at`,

    // only the open hours count, so a claim that runs overnight or over days is cut to each day it covers
    sql`SELECT d, branch_id, company_id, 'bay_minutes_booked', round(extract(epoch FROM upper(open) - lower(open)) / 60)
     FROM (
       SELECT d::date AS d, ba.branch_id, br.company_id,
         bc.time_range * tstzrange((d::date + h.opens_at) AT TIME ZONE ${BUSINESS_TZ},
           (d::date + h.closes_at) AT TIME ZONE ${BUSINESS_TZ}) AS open
       FROM bay_claim bc
       JOIN bay ba ON ba.id = bc.bay_id
       JOIN branch br ON br.id = ba.branch_id
       CROSS JOIN LATERAL generate_series(${day("lower(bc.time_range)")}, ${day("upper(bc.time_range)")}, interval '1 day') d
       JOIN branch_hours h ON h.branch_id = br.id AND h.weekday = extract(dow FROM d) AND h.opens_at IS NOT NULL
       WHERE bc.time_range && tstzrange(${from}::timestamptz, ${to}::timestamptz)
         AND d::date BETWEEN ${firstDay} AND ${lastDay}
         AND NOT EXISTS (
           SELECT 1 FROM closed_date cd WHERE cd.date = d::date AND (cd.branch_id IS NULL OR cd.branch_id = br.id)
         )
     ) claimed
     WHERE NOT isempty(open)`,

    // no Job yet means nothing to roll up, so the series comes out empty
    sql`SELECT d::date, br.id, br.company_id, 'bay_minutes_open',
       round(extract(epoch FROM h.closes_at - h.opens_at) / 60) * (SELECT count(*) FROM bay WHERE bay.branch_id = br.id AND bay.active)
     FROM generate_series(
       GREATEST(${firstDay}, COALESCE((SELECT min(${day("collected_at")}) FROM job), ${lastDay} + 1)),
       ${lastDay}, interval '1 day') d
     CROSS JOIN branch br
     JOIN branch_hours h ON h.branch_id = br.id AND h.weekday = extract(dow FROM d) AND h.opens_at IS NOT NULL
     WHERE NOT EXISTS (
       SELECT 1 FROM closed_date cd WHERE cd.date = d::date AND (cd.branch_id IS NULL OR cd.branch_id = br.id)
     )`,

    sql`SELECT ${day("cs.sold_at")}, NULL::uuid, (SELECT id FROM company WHERE code = 'wg_automotives'), 'car_sales_sen', cs.net_sen
     FROM car_sale cs WHERE cs.status = 'completed' AND ${within("cs.sold_at")}`,

    sql`SELECT ${day("cs.sold_at")}, NULL::uuid, (SELECT id FROM company WHERE code = 'wg_automotives'), 'car_sales', 1
     FROM car_sale cs WHERE cs.status = 'completed' AND ${within("cs.sold_at")}`,
  ];
}

// every metric for the MYT days in [from, to), per Branch and for all Branches; no `from` means from the start
function rolledUp(from: Date | null, to: Date) {
  const parts = metrics(from, to).map((m) => sql`(${m})`);
  return sql`WITH base (day, branch_id, company_id, metric, value) AS (${sql.join(parts, sql` UNION ALL `)})
    SELECT day, branch_id, company_id, metric, sum(value)::bigint AS value
    FROM base
    GROUP BY GROUPING SETS ((day, branch_id, company_id, metric), (day, company_id, metric))
    HAVING NOT (GROUPING(branch_id) = 0 AND branch_id IS NULL)`;
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + DAY).toISOString().slice(0, 10);

// the same numbers a finished day's rollup will hold, worked out live
export async function liveDay(db: Exec, date: string): Promise<RollupRow[]> {
  const { rows } = await db.execute<{
    day: string;
    branch_id: string | null;
    company_id: string;
    metric: string;
    value: string;
  }>(
    sql`SELECT day::text, branch_id, company_id, metric, value FROM (${rolledUp(mytAt(date), mytAt(nextDay(date)))}) r`,
  );
  return rows.map((r) => ({
    day: r.day,
    branchId: r.branch_id,
    companyId: r.company_id,
    metric: r.metric,
    value: Number(r.value),
  }));
}

async function rollUp(db: Exec, from: string | null, today: string) {
  await db.execute(sql`INSERT INTO daily_rollup (day, branch_id, company_id, metric, value)
    ${rolledUp(from ? mytAt(from) : null, mytAt(today))}`);
}

// rebuilds every finished day before `today` (a MYT date), per Branch and for all Branches
export async function rebuildRollups(db: Exec, today: string) {
  await db.execute(sql`DELETE FROM daily_rollup`);
  await rollUp(db, null, today);
}

// rolls up the finished days since the last one rolled up; run-due's lock keeps it to one at a time
export function refreshRollups(deps: { db: Db; clock: Clock }): DueJob {
  return {
    name: "daily rollups",
    async run() {
      const today = mytDay(await deps.clock.now());
      await deps.db.transaction(async (tx) => {
        const { rows } = await tx.execute<{ last: string | null }>(
          sql`SELECT max(day)::text AS last FROM daily_rollup`,
        );
        const from = rows[0]?.last ? nextDay(rows[0].last) : null;
        if (from && from >= today) return;
        await rollUp(tx, from, today);
      });
    },
  };
}
