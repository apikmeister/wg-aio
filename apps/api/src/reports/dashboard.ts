import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";
import { JOB_STEPS, TIERS } from "@wg/contract";
import type { Dashboard } from "@wg/contract";
import type { Db } from "../db/client.js";
import { SEN_PER_POINT } from "../points.js";
import { addDays, monthsUpTo, mytAt, mytDay } from "../time.js";
import { crossCompanySpends, liveDay, METRIC, signedSen } from "./rollups.js";
import type { SqlRunner } from "./rollups.js";
import { netOf, takingsOf, total, unspentPoints } from "./sums.js";
import type { Row } from "./sums.js";

type DashboardData = z.infer<typeof Dashboard>;

const atBranch = (rows: Row[], branchId: string) => rows.filter((r) => r.branchId === branchId);
const groupWide = (r: Row) => r.branchId === null;
const bayUse = (booked: number, open: number) => (open > 0 ? Math.round((100 * booked) / open) : null);
// how far above or below; nothing to compare with a zero
const percentOver = (now: number, then: number | null) =>
  then !== null && then > 0 ? Math.round((100 * (now - then)) / then) : null;

// one big PPF job skews an average, so the usual day is the middle one
const USUAL_WEEKS = 8;
const USUAL_MIN_DAYS = 4;
function usualOf(days: number[]) {
  if (days.length < USUAL_MIN_DAYS) return null;
  const sorted = [...days].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

const oneOf = (names: string[]) =>
  sql`(${sql.join(
    names.map((n) => sql`${n}`),
    sql`, `,
  )})`;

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
  const usualDays = Array.from({ length: USUAL_WEEKS }, (_, i) => addDays(yesterday, -7 * (i + 1)));

  const lastMonth = months.at(-2)!;
  const monthStart = `${month}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  const sameDay = `${lastMonth}-${yesterday.slice(8)}`;
  const soFar =
    today === monthStart
      ? null
      : {
          from: monthStart,
          to: yesterday,
          lastFrom: `${lastMonth}-01`,
          // the 31st has no match in a shorter month
          lastTo: sameDay < lastMonthEnd ? sameDay : lastMonthEnd,
        };

  // one connection and one snapshot for the whole page
  const [
    branches,
    companies,
    live,
    yesterdayRows,
    week,
    byMonth,
    flowsSinceStart,
    tiers,
    top,
    unspent,
    openJobs,
    listings,
    enquiries,
    closedDays,
    usualTakings,
    soFarRows,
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
              ])}))
            GROUP BY 1, 2, 3`,
        ),
        // one row per pair of Companies, and one without them for every Customer counted once
        tx.execute<{ from: string | null; to: string | null; points: string | null; customers: number }>(
          sql`SELECT lc.code AS "from", mc.code AS "to", sum(-ml.points) AS points,
              count(DISTINCT m.customer_id)::int AS customers
            FROM ${crossCompanySpends} AND m.at <= ${now}::timestamptz
            GROUP BY GROUPING SETS ((lc.code, mc.code), ())`,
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
        unspentPoints(tx),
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
        // only an open day has open Bay minutes
        tx.execute<{ day: string; branch_id: string; sen: string }>(
          sql`SELECT day::text, branch_id,
              COALESCE(sum(value) FILTER (WHERE starts_with(metric, ${METRIC.takings})), 0) AS sen
            FROM daily_rollup
            WHERE day IN (${sql.join(
              usualDays.map((d) => sql`${d}::date`),
              sql`, `,
            )}) AND branch_id IS NOT NULL
            GROUP BY 1, 2 HAVING bool_or(metric = ${METRIC.bayMinutesOpen})`,
        ),
        soFar
          ? tx.execute<{ branch_id: string; now: string; then: string }>(
              sql`SELECT branch_id, COALESCE(sum(value) FILTER (WHERE day >= ${soFar.from}::date), 0) AS now,
                  COALESCE(sum(value) FILTER (WHERE day <= ${soFar.lastTo}::date), 0) AS "then"
                FROM daily_rollup
                WHERE day >= ${soFar.lastFrom}::date AND day <= ${soFar.to}::date
                  AND branch_id IS NOT NULL AND starts_with(metric, ${METRIC.serviceRevenue})
                GROUP BY 1`,
            )
          : null,
      ]),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

  const branchRows = branches.rows;
  const liveRows: Row[] = live.map((r) => ({ ...r, month }));

  const dayOf = (date: string, rows: Row[]) => {
    const branches = branchRows.map((b) => {
      const here = atBranch(rows, b.id);
      const sum = (metric: string) => total(here, (r) => r.metric === metric);
      const takings = takingsOf(here);
      return {
        branchId: b.id,
        closed: closedDays.rows.some((r) => r.branch_id === b.id && r.day === date),
        bookings: sum(METRIC.bookings),
        jobsCollected: sum(METRIC.jobs),
        bayMinutesBooked: sum(METRIC.bayMinutesBooked),
        bayMinutesOpen: sum(METRIC.bayMinutesOpen),
        bayUsePercent: bayUse(sum(METRIC.bayMinutesBooked), sum(METRIC.bayMinutesOpen)),
        takings,
        netSen: netOf(takings),
      };
    });
    const noBranch = takingsOf(rows.filter(groupWide), METRIC.noBranch);
    return {
      date,
      branches,
      noBranch: { takings: noBranch, netSen: netOf(noBranch) },
      netSen: branches.reduce((s, b) => s + b.netSen, 0) + netOf(noBranch),
    };
  };

  const weekRows = [...week, ...liveRows.filter((r) => !groupWide(r))];
  const monthly = [...byMonth, ...liveRows];
  const inMonth = (m: string) => monthly.filter((r) => r.month === m);
  const thisMonth = inMonth(month);
  const monthBefore = inMonth(lastMonth);

  const outstanding = [...unspent.values()].reduce((s, p) => s + p, 0);
  const tierCount = Object.fromEntries(tiers.rows.map((r) => [r.tier, r.n]));
  const listing = Object.fromEntries(listings.rows.map((r) => [r.status, r]));

  const revenueMonths = months.map((m) => {
    const rows = inMonth(m);
    const perBranch = branchRows.map((b) => {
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
    });
    return { month: m, sen: perBranch.reduce((s, b) => s + b.sen, 0), branches: perBranch };
  });

  const yesterdayData = dayOf(yesterday, yesterdayRows);
  const openYesterday = yesterdayData.branches.filter((b) => !b.closed);
  const usualSen = (branchIds: string[]) =>
    usualOf(
      usualDays.flatMap((day) => {
        const rows = usualTakings.rows.filter((r) => r.day === day && branchIds.includes(r.branch_id));
        // a day one of them was shut isn't a fair match
        return rows.length > 0 && rows.length === branchIds.length ? [rows.reduce((s, r) => s + Number(r.sen), 0)] : [];
      }),
    );
  const usualAll = usualSen(openYesterday.map((b) => b.branchId));

  const revenueSoFar = (branchIds: string[]) => {
    const rows = soFarRows?.rows.filter((r) => branchIds.includes(r.branch_id)) ?? [];
    return percentOver(
      rows.reduce((s, r) => s + Number(r.now), 0),
      rows.reduce((s, r) => s + Number(r.then), 0),
    );
  };

  const showroomMonths = months.map((m) => {
    const rows = inMonth(m).filter(groupWide);
    return {
      month: m,
      sales: total(rows, (r) => r.metric === METRIC.carSales),
      sen: total(rows, (r) => r.metric === METRIC.carSalesSen),
    };
  });

  return {
    asOf: now.toISOString(),
    branches: branchRows.map((b) => ({ id: b.id, code: b.code, name: b.name })),
    today: dayOf(today, liveRows),
    yesterday: yesterdayData,
    usualYesterday: {
      sen: usualAll,
      percent: percentOver(netOf(openYesterday.map((b) => ({ sen: b.netSen }))), usualAll),
      branches: yesterdayData.branches.map((b) => {
        const usual = b.closed ? null : usualSen([b.branchId]);
        return {
          branchId: b.branchId,
          sen: usual,
          percent: percentOver(b.netSen, usual),
          farBelow: usual !== null && b.netSen * 2 < usual,
        };
      }),
    },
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
        const points = unspent.get(c.id) ?? 0;
        return { companyId: c.id, code: c.code, name: c.name, points, sen: points * SEN_PER_POINT };
      }),
      totals: { points: outstanding, sen: outstanding * SEN_PER_POINT },
    },
    crossCompany: {
      customers: flowsSinceStart.rows.find((f) => f.from === null)?.customers ?? 0,
      flows: companies.rows.flatMap(({ code: from }) =>
        companies.rows
          .filter(({ code }) => code !== from)
          .map(({ code: to }) => {
            const points = Number(flowsSinceStart.rows.find((f) => f.from === from && f.to === to)?.points ?? 0);
            return { from, to, points, sen: points * SEN_PER_POINT };
          }),
      ),
    },
    revenue: {
      months: revenueMonths,
      totals: {
        sen: revenueMonths.reduce((s, m) => s + m.sen, 0),
        branches: branchRows.map((b) => ({
          branchId: b.id,
          sen: revenueMonths.reduce((s, m) => s + (m.branches.find((x) => x.branchId === b.id)?.sen ?? 0), 0),
        })),
      },
      soFar: soFar && {
        ...soFar,
        percent: revenueSoFar(branchRows.map((b) => b.id)),
        branches: branchRows.map((b) => ({ branchId: b.id, percent: revenueSoFar([b.id]) })),
      },
    },
    baysAndJobs: {
      month,
      lastMonth,
      branches: branchRows.map((b) => {
        const here = atBranch(thisMonth, b.id);
        const before = atBranch(monthBefore, b.id);
        const sum = (metric: string, rows = here) => total(rows, (r) => r.metric === metric);
        return {
          branchId: b.id,
          bayMinutesBooked: sum(METRIC.bayMinutesBooked),
          bayMinutesOpen: sum(METRIC.bayMinutesOpen),
          bayUsePercent: bayUse(sum(METRIC.bayMinutesBooked), sum(METRIC.bayMinutesOpen)),
          lastMonthBayUsePercent: bayUse(sum(METRIC.bayMinutesBooked, before), sum(METRIC.bayMinutesOpen, before)),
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
    showroom: {
      listings: {
        draft: listing.draft?.n ?? 0,
        available: listing.available?.n ?? 0,
        reserved: listing.reserved?.n ?? 0,
        sold: listing.sold?.n ?? 0,
      },
      stockValueSen: Number(listing.available?.sen ?? 0) + Number(listing.reserved?.sen ?? 0),
      openEnquiries: enquiries.rows[0]?.n ?? 0,
      months: showroomMonths,
      totals: {
        sales: showroomMonths.reduce((s, m) => s + m.sales, 0),
        sen: showroomMonths.reduce((s, m) => s + m.sen, 0),
      },
    },
  };
}
