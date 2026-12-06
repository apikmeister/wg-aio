import type { PoolClient } from "pg";
import { mytAt } from "../time.js";
import { CATEGORY_SERVICES, TARGETS } from "./seed/background.js";
import { bayId, BRANCHES, COMPANY } from "./seed/catalogue.js";
import { persona } from "./seed/people.js";

type Query = Pick<PoolClient, "query">;
// a failed check says what it found
type Check = { name: string; run?: (q: Query, now: Date) => Promise<string | undefined> };

const one = async <T>(q: Query, sql: string, params: unknown[] = []) => (await q.query(sql, params)).rows[0] as T;

const AHMAD = persona("ahmad").phone;
const FARAH = persona("farah").phone;
const TAN = persona("tan").phone;

// story numbers come straight from the demo script
export const SEED_CHECKS: Check[] = [
  {
    name: "Ahmad's start",
    async run(q, now) {
      const row = await one<{ tier: string; q: number; bal: number; pend: number; lots_bal: number; lots_q: number }>(
        q,
        `SELECT c.tier, c.qualifying_points_12m AS q, c.points_balance AS bal, c.points_pending AS pend,
           (SELECT COALESCE(sum(remaining), 0)::int FROM points_lot l WHERE l.customer_id = c.id
              AND l.status = 'available' AND l.available_at <= $2 AND l.expires_at > $2) AS lots_bal,
           (SELECT COALESCE(sum(amount), 0)::int FROM points_lot l WHERE l.customer_id = c.id
              AND l.qualifying AND l.earned_at > $2 - interval '12 months' AND l.earned_at <= $2) AS lots_q
         FROM customer c WHERE c.phone = $1`,
        [AHMAD, now],
      );
      if (!row) return "no Customer";
      const want = { tier: "gold", q: 9140, bal: 3460, pend: 0, lots_bal: 3460, lots_q: 9140 };
      return same(row, want);
    },
  },
  {
    name: "G2 at 10:00",
    async run(q) {
      const row = await one<{ n: number }>(
        q,
        `SELECT count(*)::int AS n FROM bay_claim WHERE bay_id = $1 AND time_range && tstzrange($2, $3)`,
        [bayId("chr", "G2"), mytAt("2026-12-12", "10:00"), mytAt("2026-12-12", "20:30")],
      );
      return row.n === 0 ? undefined : `${row.n} claims`;
    },
  },
  { name: "Beat 6 bill" },
  { name: "Beat 7 earn" },
  { name: "+7 days" },
  { name: "F1 no-show" },
  { name: "Overrun" },
  { name: "Rajesh" },
  {
    name: "Farah",
    async run(q) {
      const row = await one<{ frozen: number; refunds: number }>(
        q,
        `SELECT
           (SELECT count(*)::int FROM points_lot l WHERE l.customer_id = c.id AND l.status = 'frozen'
              AND l.amount = 1050 AND l.remaining = 1050) AS frozen,
           (SELECT count(*)::int FROM refund_request r JOIN job j ON j.id = r.job_id
              WHERE j.customer_id = c.id AND r.status = 'open') AS refunds
         FROM customer c WHERE c.phone = $1`,
        [FARAH],
      );
      if (!row) return "no Customer";
      return same(row, { frozen: 1, refunds: 1 });
    },
  },
  {
    name: "Tan",
    async run(q) {
      const row = await one<{ n: number }>(q, "SELECT count(*)::int AS n FROM customer WHERE phone = $1", [TAN]);
      return row.n === 0 ? undefined : "she already exists";
    },
  },
  {
    name: "Liability",
    async run(q) {
      const rows = (
        await q.query<{ from_company: string; to_company: string; points: number }>(
          `SELECT l.company_id AS from_company, m.company_id AS to_company, sum(-ml.points)::int AS points
           FROM points_movement m
           JOIN points_movement_lot ml ON ml.movement_id = m.id
           JOIN points_lot l ON l.id = ml.lot_id
           WHERE m.type = 'spend' AND l.company_id <> m.company_id
           GROUP BY 1, 2`,
        )
      ).rows;
      const flow = (from: string, to: string) =>
        rows.find((r) => r.from_company === from && r.to_company === to)?.points ?? 0;
      const a = flow(COMPANY.automotives, COMPANY.detailing);
      const b = flow(COMPANY.detailing, COMPANY.automotives);
      return a > 0 && b > 0 ? undefined : `automotives->detailing ${a}, detailing->automotives ${b}`;
    },
  },
  { name: "Background", run: checkBackground },
];

function same(found: Record<string, unknown>, want: Record<string, unknown>) {
  const off = Object.entries(want).filter(([k, v]) => found[k] !== v);
  return off.length ? off.map(([k, v]) => `${k} ${String(found[k])}, expected ${String(v)}`).join("; ") : undefined;
}

const within = (value: number, target: number) => Math.abs(value - target) <= target * 0.05;

async function checkBackground(q: Query) {
  const from = mytAt(TARGETS.firstDay);
  const to = mytAt(TARGETS.lastDay, "23:59");
  const t = await one<Record<string, number>>(
    q,
    `SELECT
       (SELECT count(*) FROM customer)::int AS customers,
       (SELECT count(*) FROM vehicle WHERE NOT is_stock)::int AS vehicles,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2)::int AS jobs,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2 AND branch_id = $3)::int AS chr,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2 AND branch_id = $4)::int AS kd,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2 AND branch_id = $5)::int AS okr,
       (SELECT COALESCE(sum(amount_sen), 0) FROM payment
          WHERE company_id = $6 AND status = 'succeeded' AND paid_at BETWEEN $1 AND $2)::bigint AS revenue,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded')::int AS counter,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded' AND method = 'duitnow_qr')::int AS duitnow,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded' AND method = 'credit_card')::int AS credit,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded' AND method = 'debit_card')::int AS debit,
       (SELECT count(*) FROM payment WHERE kind = 'deposit')::int AS deposits,
       (SELECT count(*) FROM payment WHERE kind = 'deposit' AND channel = 'online')::int AS online_deposits,
       (SELECT count(*) FROM booking)::int AS bookings,
       (SELECT count(*) FROM booking WHERE status = 'no_show')::int AS no_shows,
       (SELECT count(*) FROM customer WHERE tier = 'silver')::int AS silver,
       (SELECT count(*) FROM customer WHERE tier = 'gold')::int AS gold,
       (SELECT count(*) FROM customer WHERE tier = 'platinum')::int AS platinum,
       (SELECT count(*) FROM customer WHERE tier = 'black')::int AS black,
       (SELECT count(*) FROM login WHERE customer_id IS NOT NULL)::int AS claimed,
       (SELECT COALESCE(sum(points), 0) FROM points_movement WHERE points > 0)::bigint AS issued,
       (SELECT COALESCE(sum(-points), 0) FROM points_movement WHERE type = 'expire')::bigint AS expired`,
    [from, to, BRANCHES.chr.id, BRANCHES.kd.id, BRANCHES.okr.id, COMPANY.detailing],
  );
  const n = (k: string) => Number(t[k]);
  const share = (k: string, of: string) => n(k) / n(of);
  const tests: [string, number, number][] = [
    ["customers", n("customers"), TARGETS.customers],
    ["vehicles", n("vehicles"), TARGETS.vehicles],
    ["jobs", n("jobs"), TARGETS.jobs],
    ["revenue", n("revenue"), TARGETS.revenueSen],
    ["Cheras share", share("chr", "jobs"), TARGETS.branchShare.chr],
    ["Kota Damansara share", share("kd", "jobs"), TARGETS.branchShare.kd],
    ["Old Klang Road share", share("okr", "jobs"), TARGETS.branchShare.okr],
    ["DuitNow share", share("duitnow", "counter"), TARGETS.methodShare.duitnow_qr],
    ["credit card share", share("credit", "counter"), TARGETS.methodShare.credit_card],
    ["debit card share", share("debit", "counter"), TARGETS.methodShare.debit_card],
    ["online Deposits", share("online_deposits", "deposits"), TARGETS.depositsOnline],
    ["no-shows", share("no_shows", "bookings"), TARGETS.noShowRate],
    ["claimed", share("claimed", "customers"), TARGETS.claimed],
    ["expired Points", share("expired", "issued"), TARGETS.expiredShare],
    ["Silver", n("silver"), TARGETS.tiers.silver],
    ["Gold", n("gold"), TARGETS.tiers.gold],
    ["Platinum", n("platinum"), TARGETS.tiers.platinum],
  ];
  const mix = await jobMix(q, from, to);
  for (const [category, target] of Object.entries(TARGETS.mix)) {
    tests.push([`${category} share`, (mix[category] ?? 0) / n("jobs"), target]);
  }
  const off = tests.filter(([, value, target]) => !within(value, target));
  if (n("black") !== TARGETS.tiers.black) off.push(["Black", n("black"), TARGETS.tiers.black]);
  return off.length ? off.map(([k, v, w]) => `${k} ${round(v)}, target ${round(w)}`).join("; ") : undefined;
}

async function jobMix(q: Query, from: Date, to: Date) {
  const params: unknown[] = [from, to];
  const cases = CATEGORY_SERVICES.map(([category, services]) => {
    params.push(services, category);
    return `WHEN bool_or(s.code::text = ANY($${params.length - 1}::text[])) THEN $${params.length}::text`;
  });
  const { rows } = await q.query<{ category: string; n: number }>(
    `SELECT category, count(*)::int AS n FROM (
       SELECT CASE ${cases.join(" ")} ELSE 'wash' END AS category
       FROM job j
       JOIN agreed_work aw ON aw.job_id = j.id AND aw.status = 'agreed'
       JOIN agreed_work_line l ON l.agreed_work_id = aw.id
       LEFT JOIN quotation_line ql ON ql.id = l.quotation_line_id
       JOIN service s ON s.id = COALESCE(l.service_id, ql.service_id)
       WHERE j.collected_at BETWEEN $1 AND $2
       GROUP BY j.id
     ) x GROUP BY 1`,
    params,
  );
  return Object.fromEntries(rows.map((r) => [r.category, r.n]));
}

const round = (x: number) => (Number.isInteger(x) ? x : Math.round(x * 1000) / 1000);

export async function runSeedChecks(q: Query, now: Date) {
  // read-only, but run on a throwaway copy of the state all the same
  await q.query("SAVEPOINT seed_checks");
  try {
    const results: { name: string; status: "passed" | "not-built-yet" }[] = [];
    for (const check of SEED_CHECKS) {
      if (!check.run) {
        results.push({ name: check.name, status: "not-built-yet" });
        continue;
      }
      const problem = await check.run(q, now);
      if (problem) return { ok: false as const, failedCheck: check.name, detail: problem };
      results.push({ name: check.name, status: "passed" });
    }
    return { ok: true as const, results };
  } finally {
    await q.query("ROLLBACK TO SAVEPOINT seed_checks");
  }
}
