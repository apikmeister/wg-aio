import type { PoolClient } from "pg";
import { BUSINESS_TZ } from "../time.js";

const day = (col: string) => `((${col}) AT TIME ZONE '${BUSINESS_TZ}')::date`;

// each one yields (day, branch_id, company_id, metric, value) rows at Branch level, or with no Branch
const METRICS = [
  `SELECT ${day("p.paid_at")}, p.branch_id, p.company_id, 'payments_sen:method:' || p.method,
     CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END
   FROM payment p WHERE p.status = 'succeeded'`,

  // what was paid for a Job, shared across its agreed lines by list price; largest remainders get the odd sen
  `SELECT d, branch_id, company_id, 'revenue_sen:service:' || code,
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
     WHERE j.collected_at IS NOT NULL AND aw.total_sen > 0
   ) lines`,

  `SELECT ${day("j.collected_at")}, j.branch_id, br.company_id, 'jobs', 1
   FROM job j JOIN branch br ON br.id = j.branch_id WHERE j.collected_at IS NOT NULL`,

  `SELECT ${day("lower(b.time_range)")}, b.branch_id, br.company_id, 'no_shows', 1
   FROM booking b JOIN branch br ON br.id = b.branch_id WHERE b.status = 'no_show'`,

  `SELECT ${day("lower(b.time_range)")}, b.branch_id, br.company_id, 'deposits_' || b.deposit_outcome || '_sen', p.amount_sen
   FROM booking b
   JOIN branch br ON br.id = b.branch_id
   JOIN payment p ON p.booking_id = b.id AND p.kind = 'deposit' AND p.status = 'succeeded'
   WHERE b.deposit_outcome IN ('kept', 'refunded')`,

  `SELECT ${day("m.at")}, m.branch_id, m.company_id,
     CASE m.type WHEN 'spend' THEN 'points_spent' WHEN 'expire' THEN 'points_expired'
       WHEN 'clawback' THEN 'points_clawed' ELSE 'points_issued' END,
     abs(m.points)
   FROM points_movement m
   WHERE m.type IN ('spend', 'expire', 'clawback') OR (m.type IN ('earn', 'adjust') AND m.points > 0)`,

  // spent at one Company from another Company's Lots, filed under where it was spent
  `SELECT ${day("m.at")}, m.branch_id, m.company_id, 'cross_company_points:' || lc.code || '->' || mc.code, -ml.points
   FROM points_movement m
   JOIN points_movement_lot ml ON ml.movement_id = m.id
   JOIN points_lot l ON l.id = ml.lot_id
   JOIN company lc ON lc.id = l.company_id
   JOIN company mc ON mc.id = m.company_id
   WHERE m.type = 'spend' AND l.company_id <> m.company_id`,

  `SELECT DISTINCT ON (d, j.branch_id, j.customer_id) ${day("j.collected_at")} AS d, j.branch_id, br.company_id,
     CASE WHEN c.first_job_collected_at = j.collected_at THEN 'new_customers' ELSE 'returning_customers' END, 1
   FROM job j JOIN branch br ON br.id = j.branch_id JOIN customer c ON c.id = j.customer_id
   WHERE j.collected_at IS NOT NULL
   ORDER BY d, j.branch_id, j.customer_id, j.collected_at`,

  `SELECT ${day("lower(bc.time_range)")}, ba.branch_id, br.company_id, 'bay_minutes_booked',
     round(extract(epoch FROM upper(bc.time_range) - lower(bc.time_range)) / 60)
   FROM bay_claim bc JOIN bay ba ON ba.id = bc.bay_id JOIN branch br ON br.id = ba.branch_id`,

  `SELECT d::date, br.id, br.company_id, 'bay_minutes_open',
     round(extract(epoch FROM h.closes_at - h.opens_at) / 60) * (SELECT count(*) FROM bay WHERE bay.branch_id = br.id AND bay.active)
   FROM generate_series((SELECT min(${day("collected_at")}) FROM job), $1::date - 1, interval '1 day') d
   CROSS JOIN branch br
   JOIN branch_hours h ON h.branch_id = br.id AND h.weekday = extract(dow FROM d) AND h.opens_at IS NOT NULL
   WHERE NOT EXISTS (
     SELECT 1 FROM closed_date cd WHERE cd.date = d::date AND (cd.branch_id IS NULL OR cd.branch_id = br.id)
   )`,

  `SELECT ${day("cs.sold_at")}, NULL::uuid, (SELECT id FROM company WHERE code = 'wg_automotives'), 'car_sales_sen', cs.net_sen
   FROM car_sale cs WHERE cs.status = 'completed'`,
];

// rebuilds every finished day before `today` (a MYT date), per Branch and for all Branches
export async function rebuildRollups(client: Pick<PoolClient, "query">, today: string) {
  await client.query("DELETE FROM daily_rollup");
  for (const metric of METRICS) {
    await client.query(
      `WITH base (day, branch_id, company_id, metric, value) AS (${metric})
       INSERT INTO daily_rollup (day, branch_id, company_id, metric, value)
       SELECT day, branch_id, company_id, metric, sum(value)::bigint
       FROM base WHERE day < $1::date
       GROUP BY GROUPING SETS ((day, branch_id, company_id, metric), (day, company_id, metric))
       HAVING NOT (GROUPING(branch_id) = 0 AND branch_id IS NULL)`,
      [today],
    );
  }
}
