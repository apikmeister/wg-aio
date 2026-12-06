import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";
import { JOB_STEPS, PAYMENT_METHODS, TIERS } from "@wg/contract";
import type { Dashboard } from "@wg/contract";
import type { Db } from "../db/client.js";
import { SEN_PER_POINT } from "../points.js";
import { addDays, monthsUpTo, mytAt, mytDay } from "../time.js";
import { crossCompanySpends, liveDay, METRIC, pointsFlow, signedSen } from "./rollups.js";
import type { RollupRow } from "./rollups.js";

type DashboardData = z.infer<typeof Dashboard>;
type Row = Pick<RollupRow, "branchId" | "metric" | "value"> & { month?: string };
type SqlRunner = Pick<Db, "execute">;

const total = (rows: Row[], keep: (r: Row) => boolean) => rows.filter(keep).reduce((s, r) => s + r.value, 0);
const atBranch = (rows: Row[], branchId: string) => rows.filter((r) => r.branchId === branchId);
const groupWide = (r: Row) => r.branchId === null;
const bayUse = (booked: number, open: number) => (open > 0 ? Math.round((100 * booked) / open) : null);
const oneOf = (names: string[]) =>
  sql`(${sql.join(
    names.map((n) => sql`${n}`),
    sql`, `,
  )})`;

function takingsOf(rows: Row[], prefix = "") {
  return PAYMENT_METHODS.map((method) => {
    const sum = (metric: string) => total(rows, (r) => r.metric === prefix + metric + method);
    return {
      method,
      sen: sum(METRIC.takings),
      refundedSen: sum(METRIC.refunds),
      voidedSen: sum(METRIC.voids),
      replacementSen: sum(METRIC.replacements),
    };
  }).filter((t) => t.sen || t.refundedSen || t.voidedSen || t.replacementSen);
}

async function rowsOf(db: SqlRunner, query: SQL) {
  const { rows } = await db.execute<{ month?: string; branch_id: string | null; metric: string; value: string }>(query);
  return rows.map((r) => ({
    branchId: r.branch_id,
    metric: r.metric,
    value: Number(r.value),
    ...(r.month ? { month: r.month } : {}),
  }));
}

export async function readDashboard(db: Db, now: Date): Promise<DashboardData> {
  const today = mytDay(now);
  const yesterday = addDays(today, -1);
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const months = monthsUpTo(today, 13);
  const month = today.slice(0, 7);
  const firstMonthDay = `${months[0]}-01`;
  const yearAgo = addDays(today, -365);

  // one connection and one snapshot for the whole page
  const [
    branches,
    companies,
    live,
    yesterdayRows,
    week,
    byMonth,
    pointsSinceStart,
    flowsSinceStart,
    tiers,
    top,
    unspent,
    openJobs,
    listings,
    enquiries,
    closedDays,
  ] = await db.transaction(
    (tx) =>
      Promise.all([
        tx.execute<{ id: string; code: string; name: string }>(
          sql`SELECT id, code, name->>'en' AS name FROM branch ORDER BY name->>'en'`,
        ),
        tx.execute<{ id: string; code: string; name: string }>(
          sql`SELECT id, code, display_name AS name FROM company ORDER BY code`,
        ),
        liveDay(tx, today),
        rowsOf(tx, sql`SELECT branch_id, metric, value FROM daily_rollup WHERE day = ${yesterday}::date`),
        rowsOf(
          tx,
          sql`SELECT branch_id, metric, sum(value) AS value FROM daily_rollup
            WHERE day >= ${monday}::date AND day < ${today}::date AND branch_id IS NOT NULL
              AND metric IN ${oneOf([METRIC.noShows, METRIC.depositsKept, METRIC.depositsRefunded])}
            GROUP BY 1, 2`,
        ),
        rowsOf(
          tx,
          sql`SELECT to_char(day, 'YYYY-MM') AS month, branch_id, metric, sum(value) AS value FROM daily_rollup
            WHERE day >= ${firstMonthDay}::date AND day < ${today}::date AND (
              (branch_id IS NOT NULL AND (starts_with(metric, ${METRIC.serviceRevenue})
                OR metric IN ${oneOf([METRIC.jobs, METRIC.bayMinutesBooked, METRIC.bayMinutesOpen])}))
              OR (branch_id IS NULL AND metric IN ${oneOf([
                METRIC.carSales,
                METRIC.carSalesSen,
                METRIC.newCustomers,
                METRIC.returningCustomers,
                METRIC.pointsIssued,
                METRIC.pointsSpent,
                METRIC.pointsExpired,
                METRIC.pointsClawed,
              ])}))
            GROUP BY 1, 2, 3`,
        ),
        rowsOf(
          tx,
          sql`SELECT NULL AS branch_id, ${pointsFlow.metric} AS metric, sum(abs(m.points)) AS value
            FROM ${pointsFlow.of} AND m.at <= ${now}::timestamptz
            GROUP BY 2`,
        ),
        tx.execute<{ from: string; to: string; points: string }>(
          sql`SELECT lc.code AS "from", mc.code AS "to", sum(-ml.points) AS points
            FROM ${crossCompanySpends} AND m.at <= ${now}::timestamptz
            GROUP BY 1, 2 ORDER BY 1, 2`,
        ),
        tx.execute<{ tier: string; n: number }>(
          sql`SELECT tier, count(*)::int AS n FROM customer WHERE merged_into_id IS NULL GROUP BY tier`,
        ),
        // Branch payments only; car sales show in the Showroom block
        tx.execute<{ id: string; name: string; tier: string; sen: string }>(
          sql`SELECT c.id, c.name, c.tier, sum(${signedSen}) AS sen
            FROM payment p
            LEFT JOIN job j ON j.id = p.job_id
            LEFT JOIN booking b ON b.id = p.booking_id
            JOIN customer c ON c.id = COALESCE(j.customer_id, b.customer_id)
            WHERE p.status = 'succeeded' AND p.branch_id IS NOT NULL
              AND p.paid_at >= ${mytAt(yearAgo)}::timestamptz AND p.paid_at <= ${now}::timestamptz
            GROUP BY c.id ORDER BY sen DESC, c.id LIMIT 5`,
        ),
        tx.execute<{ company_id: string; points: string }>(
          sql`SELECT company_id, sum(remaining) AS points FROM points_lot WHERE status <> 'closed' GROUP BY company_id`,
        ),
        tx.execute<{ branch_id: string; step: string; n: number }>(
          sql`SELECT branch_id, step, count(*)::int AS n FROM job WHERE step NOT IN ('collected', 'cancelled') GROUP BY 1, 2`,
        ),
        tx.execute<{ status: string; n: number; sen: string }>(
          sql`SELECT status, count(*)::int AS n, sum(price_sen) AS sen FROM listing GROUP BY status`,
        ),
        tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM enquiry WHERE status = 'open'`),
        tx.execute<{ branch_id: string; day: string }>(
          sql`SELECT br.id AS branch_id, d::text AS day
            FROM branch br CROSS JOIN unnest(ARRAY[${today}::date, ${yesterday}::date]) d
            WHERE EXISTS (SELECT 1 FROM closed_date cd WHERE cd.date = d AND (cd.branch_id IS NULL OR cd.branch_id = br.id))
              OR NOT EXISTS (
                SELECT 1 FROM branch_hours h
                WHERE h.branch_id = br.id AND h.weekday = extract(dow FROM d) AND h.opens_at IS NOT NULL
              )`,
        ),
      ]),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

  const branchRows = branches.rows;
  const liveRows: Row[] = live.map((r) => ({ ...r, month }));

  const dayOf = (date: string, rows: Row[]) => ({
    date,
    branches: branchRows.map((b) => {
      const here = atBranch(rows, b.id);
      const sum = (metric: string) => total(here, (r) => r.metric === metric);
      return {
        branchId: b.id,
        closed: closedDays.rows.some((r) => r.branch_id === b.id && r.day === date),
        bookings: sum(METRIC.bookings),
        jobsCollected: sum(METRIC.jobs),
        bayMinutesBooked: sum(METRIC.bayMinutesBooked),
        bayMinutesOpen: sum(METRIC.bayMinutesOpen),
        bayUsePercent: bayUse(sum(METRIC.bayMinutesBooked), sum(METRIC.bayMinutesOpen)),
        takings: takingsOf(here),
      };
    }),
    noBranch: { takings: takingsOf(rows.filter(groupWide), METRIC.noBranch) },
  });

  const weekRows = [...week, ...liveRows.filter((r) => !groupWide(r))];
  const monthly = [...byMonth, ...liveRows];
  const inMonth = (m: string) => monthly.filter((r) => r.month === m);
  const thisMonth = inMonth(month);

  const flowsOf = (rows: Row[]) => {
    const sum = (metric: string) => total(rows, (r) => groupWide(r) && r.metric === metric);
    return {
      issued: sum(METRIC.pointsIssued),
      spent: sum(METRIC.pointsSpent),
      expired: sum(METRIC.pointsExpired),
      clawedBack: sum(METRIC.pointsClawed),
    };
  };

  const unspentBy = new Map(unspent.rows.map((r) => [r.company_id, Number(r.points)]));
  const outstanding = [...unspentBy.values()].reduce((s, p) => s + p, 0);
  const tierCount = Object.fromEntries(tiers.rows.map((r) => [r.tier, r.n]));
  const listing = Object.fromEntries(listings.rows.map((r) => [r.status, r]));

  return {
    asOf: now.toISOString(),
    branches: branchRows.map((b) => ({ id: b.id, code: b.code, name: b.name })),
    today: dayOf(today, liveRows),
    yesterday: dayOf(yesterday, yesterdayRows),
    noShows: {
      from: monday,
      to: today,
      branches: branchRows.map((b) => {
        const here = atBranch(weekRows, b.id);
        const sum = (metric: string) => total(here, (r) => r.metric === metric);
        return {
          branchId: b.id,
          noShows: sum(METRIC.noShows),
          depositsKeptSen: sum(METRIC.depositsKept),
          depositsRefundedSen: sum(METRIC.depositsRefunded),
        };
      }),
    },
    pointsOwed: {
      companies: companies.rows.map((c) => {
        const points = unspentBy.get(c.id) ?? 0;
        return { companyId: c.id, code: c.code, name: c.name, points, sen: points * SEN_PER_POINT };
      }),
      flows: flowsSinceStart.rows.map((f) => ({ from: f.from, to: f.to, points: Number(f.points) })),
    },
    revenue: {
      months: months.map((m) => {
        const rows = inMonth(m);
        return {
          month: m,
          branches: branchRows.map((b) => {
            const here = atBranch(rows, b.id);
            const services = new Map<string, number>();
            for (const r of here.filter((r) => r.metric.startsWith(METRIC.serviceRevenue))) {
              const code = r.metric.slice(METRIC.serviceRevenue.length);
              services.set(code, (services.get(code) ?? 0) + r.value);
            }
            return {
              branchId: b.id,
              sen: [...services.values()].reduce((s, v) => s + v, 0),
              jobs: total(here, (r) => r.metric === METRIC.jobs),
              services: [...services]
                .map(([code, sen]) => ({ code, sen }))
                .sort((a, b) => b.sen - a.sen || (a.code < b.code ? -1 : 1)),
            };
          }),
        };
      }),
    },
    baysAndJobs: {
      month,
      branches: branchRows.map((b) => {
        const here = atBranch(thisMonth, b.id);
        const sum = (metric: string) => total(here, (r) => r.metric === metric);
        return {
          branchId: b.id,
          bayMinutesBooked: sum(METRIC.bayMinutesBooked),
          bayMinutesOpen: sum(METRIC.bayMinutesOpen),
          bayUsePercent: bayUse(sum(METRIC.bayMinutesBooked), sum(METRIC.bayMinutesOpen)),
          jobsCollected: sum(METRIC.jobs),
          open: JOB_STEPS.flatMap((step) => {
            const jobs = openJobs.rows.find((r) => r.branch_id === b.id && r.step === step)?.n ?? 0;
            return jobs ? [{ step, jobs }] : [];
          }),
        };
      }),
    },
    customers: {
      month,
      new: total(thisMonth, (r) => groupWide(r) && r.metric === METRIC.newCustomers),
      returning: total(thisMonth, (r) => groupWide(r) && r.metric === METRIC.returningCustomers),
      perTier: Object.fromEntries(TIERS.map((t) => [t, tierCount[t] ?? 0])) as DashboardData["customers"]["perTier"],
      top: top.rows.map((r) => ({
        customerId: r.id,
        name: r.name,
        tier: r.tier as DashboardData["customers"]["top"][number]["tier"],
        paidSen: Number(r.sen),
      })),
    },
    club: {
      month,
      thisMonth: flowsOf(thisMonth),
      sinceStart: flowsOf(pointsSinceStart),
      outstanding: { points: outstanding, sen: outstanding * SEN_PER_POINT },
    },
    showroom: {
      listings: {
        draft: listing.draft?.n ?? 0,
        available: listing.available?.n ?? 0,
        reserved: listing.reserved?.n ?? 0,
        sold: listing.sold?.n ?? 0,
      },
      stockValueSen: Number(listing.available?.sen ?? 0) + Number(listing.reserved?.sen ?? 0),
      openEnquiries: enquiries.rows[0]?.n ?? 0,
      months: months.map((m) => {
        const rows = inMonth(m).filter(groupWide);
        return {
          month: m,
          sales: total(rows, (r) => r.metric === METRIC.carSales),
          sen: total(rows, (r) => r.metric === METRIC.carSalesSen),
        };
      }),
    },
  };
}
