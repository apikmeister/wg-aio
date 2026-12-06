import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";
import { JOB_STEPS, PAYMENT_METHODS, TIERS } from "@wg/contract";
import type { Dashboard } from "@wg/contract";
import type { Db } from "../db/client.js";
import { DAY, mytAt, mytDay } from "../time.js";
import { liveDay } from "./rollups.js";
import type { RollupRow } from "./rollups.js";

type Out = z.infer<typeof Dashboard>;
// a Point is worth RM0.05
const SEN_PER_POINT = 5;
type Row = Pick<RollupRow, "branchId" | "metric" | "value"> & { month?: string };

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
function monthsUpTo(day: string, count: number) {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - count + i, 1));
    return d.toISOString().slice(0, 7);
  });
}

const sum = (rows: Row[], keep: (r: Row) => boolean) => rows.filter(keep).reduce((s, r) => s + r.value, 0);
const PREFIX = { method: "payments_sen:method:", service: "revenue_sen:service:", flow: "cross_company_points:" };

async function rowsOf(db: Db, query: SQL) {
  const { rows } = await db.execute<{ month?: string; branch_id: string | null; metric: string; value: string }>(query);
  return rows.map((r) => ({
    branchId: r.branch_id,
    metric: r.metric,
    value: Number(r.value),
    ...(r.month ? { month: r.month } : {}),
  }));
}

export async function readDashboard(db: Db, now: Date): Promise<Out> {
  const today = mytDay(now);
  const yesterday = addDays(today, -1);
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const months = monthsUpTo(today, 13);
  const month = today.slice(0, 7);
  const firstMonthDay = `${months[0]}-01`;
  const yearAgo = addDays(today, -365);

  const [branches, companies, live, past, week, byMonth, sinceStart, tiers, top, owed, open, listings, enquiries] =
    await Promise.all([
      db.execute<{ id: string; code: string; name: string }>(
        sql`SELECT id, code, name->>'en' AS name FROM branch ORDER BY name->>'en'`,
      ),
      db.execute<{ id: string; code: string; name: string }>(
        sql`SELECT id, code, display_name AS name FROM company ORDER BY code`,
      ),
      liveDay(db, today),
      rowsOf(db, sql`SELECT branch_id, metric, value FROM daily_rollup WHERE day = ${yesterday}::date`),
      rowsOf(
        db,
        sql`SELECT branch_id, metric, sum(value) AS value FROM daily_rollup
          WHERE day >= ${monday}::date AND day < ${today}::date AND branch_id IS NOT NULL
            AND metric IN ('no_shows', 'deposits_kept_sen', 'deposits_refunded_sen')
          GROUP BY 1, 2`,
      ),
      rowsOf(
        db,
        sql`SELECT to_char(day, 'YYYY-MM') AS month, branch_id, metric, sum(value) AS value FROM daily_rollup
          WHERE day >= ${firstMonthDay}::date AND day < ${today}::date AND (
            (branch_id IS NOT NULL AND (metric LIKE 'revenue_sen:service:%' OR metric IN ('jobs', 'bay_minutes_booked', 'bay_minutes_open')))
            OR (branch_id IS NULL AND metric IN ('car_sales', 'car_sales_sen', 'new_customers', 'returning_customers',
              'points_issued', 'points_spent', 'points_expired', 'points_clawed')))
          GROUP BY 1, 2, 3`,
      ),
      rowsOf(
        db,
        sql`SELECT NULL AS branch_id, metric, sum(value) AS value FROM daily_rollup
          WHERE branch_id IS NULL AND day < ${today}::date
            AND (metric IN ('points_issued', 'points_spent', 'points_expired', 'points_clawed') OR metric LIKE 'cross_company_points:%')
          GROUP BY 2`,
      ),
      db.execute<{ tier: string; n: number }>(
        sql`SELECT tier, count(*)::int AS n FROM customer WHERE merged_into_id IS NULL GROUP BY tier`,
      ),
      // Branch payments only; car sales show in the Showroom block
      db.execute<{ id: string; name: string; tier: string; sen: string }>(
        sql`SELECT c.id, c.name, c.tier, sum(CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END) AS sen
          FROM payment p
          LEFT JOIN job j ON j.id = p.job_id
          LEFT JOIN booking b ON b.id = p.booking_id
          JOIN customer c ON c.id = COALESCE(j.customer_id, b.customer_id)
          WHERE p.status = 'succeeded' AND p.branch_id IS NOT NULL
            AND p.paid_at >= ${mytAt(yearAgo)}::timestamptz AND p.paid_at <= ${now}::timestamptz
          GROUP BY c.id ORDER BY sen DESC, c.id LIMIT 5`,
      ),
      db.execute<{ company_id: string; points: string }>(
        sql`SELECT company_id, sum(remaining) AS points FROM points_lot WHERE status <> 'closed' GROUP BY company_id`,
      ),
      db.execute<{ branch_id: string; step: string; n: number }>(
        sql`SELECT branch_id, step, count(*)::int AS n FROM job WHERE step NOT IN ('collected', 'cancelled') GROUP BY 1, 2`,
      ),
      db.execute<{ status: string; n: number; sen: string }>(
        sql`SELECT status, count(*)::int AS n, sum(price_sen) AS sen FROM listing GROUP BY status`,
      ),
      db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM enquiry WHERE status = 'open'`),
    ]);

  const branchRows = branches.rows;
  const companyRows = companies.rows;
  const liveRows: Row[] = live.map((r) => ({ ...r, month }));
  const groupWide = (r: Row) => r.branchId === null;

  const dayOf = (date: string, rows: Row[]) => ({
    date,
    branches: branchRows.map((b) => {
      const mine = rows.filter((r) => r.branchId === b.id);
      const metric = (name: string) => sum(mine, (r) => r.metric === name);
      return {
        branchId: b.id,
        bookings: metric("bookings"),
        jobsCollected: metric("jobs"),
        bayMinutesBooked: metric("bay_minutes_booked"),
        bayMinutesOpen: metric("bay_minutes_open"),
        takings: PAYMENT_METHODS.map((method) => ({ method, sen: metric(PREFIX.method + method) })).filter(
          (t) => t.sen !== 0,
        ),
      };
    }),
  });

  const weekRows = [...week, ...liveRows.filter((r) => r.branchId !== null)];
  const monthly = [...byMonth, ...liveRows];
  const inMonth = (m: string) => monthly.filter((r) => r.month === m);
  const thisMonth = inMonth(month);
  const allTime = [...sinceStart, ...liveRows.filter(groupWide)];

  const flowsOf = (rows: Row[]) => ({
    issued: sum(rows, (r) => groupWide(r) && r.metric === "points_issued"),
    spent: sum(rows, (r) => groupWide(r) && r.metric === "points_spent"),
    expired: sum(rows, (r) => groupWide(r) && r.metric === "points_expired"),
    clawedBack: sum(rows, (r) => groupWide(r) && r.metric === "points_clawed"),
  });

  const flows = new Map<string, number>();
  for (const r of allTime.filter((r) => r.metric.startsWith(PREFIX.flow))) {
    const key = r.metric.slice(PREFIX.flow.length);
    flows.set(key, (flows.get(key) ?? 0) + r.value);
  }

  const owedBy = new Map(owed.rows.map((r) => [r.company_id, Number(r.points)]));
  const outstanding = [...owedBy.values()].reduce((s, p) => s + p, 0);
  const tierCount = Object.fromEntries(tiers.rows.map((r) => [r.tier, r.n]));
  const listing = Object.fromEntries(listings.rows.map((r) => [r.status, r]));

  return {
    asOf: now.toISOString(),
    branches: branchRows.map((b) => ({ id: b.id, code: b.code, name: b.name })),
    today: dayOf(today, liveRows),
    yesterday: dayOf(yesterday, past),
    noShows: {
      from: monday,
      to: today,
      branches: branchRows.map((b) => {
        const mine = weekRows.filter((r) => r.branchId === b.id);
        return {
          branchId: b.id,
          noShows: sum(mine, (r) => r.metric === "no_shows"),
          depositsKeptSen: sum(mine, (r) => r.metric === "deposits_kept_sen"),
          depositsRefundedSen: sum(mine, (r) => r.metric === "deposits_refunded_sen"),
        };
      }),
    },
    pointsOwed: {
      companies: companyRows.map((c) => {
        const points = owedBy.get(c.id) ?? 0;
        return { companyId: c.id, code: c.code, name: c.name, points, sen: points * SEN_PER_POINT };
      }),
      flows: [...flows]
        .map(([key, points]) => {
          const [from, to] = key.split("->") as [string, string];
          return { from, to, points };
        })
        .sort((a, b) => (a.from + a.to < b.from + b.to ? -1 : 1)),
    },
    revenue: {
      months: months.map((m) => {
        const rows = inMonth(m);
        return {
          month: m,
          branches: branchRows.map((b) => {
            const mine = rows.filter((r) => r.branchId === b.id);
            const services = new Map<string, number>();
            for (const r of mine.filter((r) => r.metric.startsWith(PREFIX.service))) {
              const code = r.metric.slice(PREFIX.service.length);
              services.set(code, (services.get(code) ?? 0) + r.value);
            }
            return {
              branchId: b.id,
              sen: [...services.values()].reduce((s, v) => s + v, 0),
              jobs: sum(mine, (r) => r.metric === "jobs"),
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
        const mine = thisMonth.filter((r) => r.branchId === b.id);
        return {
          branchId: b.id,
          bayMinutesBooked: sum(mine, (r) => r.metric === "bay_minutes_booked"),
          bayMinutesOpen: sum(mine, (r) => r.metric === "bay_minutes_open"),
          jobsCollected: sum(mine, (r) => r.metric === "jobs"),
          open: JOB_STEPS.flatMap((step) => {
            const jobs = open.rows.find((r) => r.branch_id === b.id && r.step === step)?.n ?? 0;
            return jobs ? [{ step, jobs }] : [];
          }),
        };
      }),
    },
    customers: {
      month,
      new: sum(thisMonth, (r) => groupWide(r) && r.metric === "new_customers"),
      returning: sum(thisMonth, (r) => groupWide(r) && r.metric === "returning_customers"),
      perTier: Object.fromEntries(TIERS.map((t) => [t, tierCount[t] ?? 0])) as Out["customers"]["perTier"],
      top: top.rows.map((r) => ({
        customerId: r.id,
        name: r.name,
        tier: r.tier as Out["customers"]["top"][number]["tier"],
        paidSen: Number(r.sen),
      })),
    },
    club: {
      month,
      thisMonth: flowsOf(thisMonth),
      sinceStart: flowsOf(allTime),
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
          sales: sum(rows, (r) => r.metric === "car_sales"),
          sen: sum(rows, (r) => r.metric === "car_sales_sen"),
        };
      }),
    },
  };
}
