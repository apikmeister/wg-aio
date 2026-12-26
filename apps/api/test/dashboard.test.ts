import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { Dashboard as DashboardSchema } from "@wg/contract";
import { dueJobs } from "../src/bootstrap.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { freshIp, latestCode, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
import { createDueRunner } from "../src/due/runner.js";
import type { DueJob } from "../src/due/runner.js";
import { liveDay } from "../src/reports/rollups.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();

let resetService: DemoReset;
const bucket = memoryStorage();
// stands in for a due job that writes into a day the same run is about to roll up
let recordNext: (() => Promise<unknown>) | undefined;
const recorder: DueJob = {
  name: "test recorder",
  async run() {
    const record = recordNext;
    recordNext = undefined;
    await record?.();
  },
};
// the real due jobs, so a clock move rolls up the days it passes
const t = demoApp(pg, {}, (d) => ({
  demoReset: (ctx) => resetService(ctx),
  storage: bucket.storage,
  runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage }, [recorder])),
}));

type Dashboard = z.infer<typeof DashboardSchema>;

let admin: string;
let root: string;
const cookies: Record<string, string> = {};

async function signIn(identifier: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier, password: DEMO.personaPassword },
    cookie: admin,
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  return both(admin, sessionCookie(res));
}

const dashboard = (cookie: string | undefined, site: "admin" | "club" | "root" = "admin", query = "") =>
  t.get(site, `/api/admin/dashboard${query}`, { cookie });

async function read(cookie = cookies.owner!) {
  const res = await dashboard(cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Dashboard;
}

const branchOf = (d: Dashboard, name: string) => d.branches.find((b) => b.name === name)!.id;
const near = (value: number, target: number) => expect(Math.abs(value - target)).toBeLessThanOrEqual(target * 0.05);
const total = <T>(items: T[], of: (item: T) => number) => items.reduce((s, i) => s + of(i), 0);
const RM = 100;

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  root = await enter(t, "root");
  admin = await enter(t, "admin");
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root });
  expect(res.status).toBe(200);
  cookies.owner = await signIn("owner@example.test");
}, 120_000);

describe("the Owner dashboard at 08:00 on story day", () => {
  it("shows today's Bookings and Bay use at Cheras, straight from the board", async () => {
    const d = await read();
    expect(d.asOf).toBe("2026-12-12T00:00:00.000Z");
    expect(d.today.date).toBe("2026-12-12");
    const cheras = d.today.branches.find((b) => b.branchId === branchOf(d, "Cheras"))!;
    // W1 30+60+30, W2 60, G1 180+210, F1 210 minutes; five Bays open 10:00 to 21:00
    expect(cheras).toMatchObject({ bookings: 7, bayMinutesBooked: 780, bayMinutesOpen: 5 * 660 });
  });

  it("sends today's Bay use at Cheras as a whole percentage", async () => {
    const d = await read();
    const { rows } = await pg.owner.query<{ pct: string }>(
      `SELECT round(100 * sum(extract(epoch FROM upper(r) - lower(r)) / 60)
         / ((SELECT count(*) FROM bay WHERE branch_id = br.id AND active) * 660)) AS pct
       FROM branch br
       JOIN bay ba ON ba.branch_id = br.id
       JOIN bay_claim bc ON bc.bay_id = ba.id
       CROSS JOIN LATERAL (SELECT bc.time_range * tstzrange('2026-12-12 10:00+08', '2026-12-12 21:00+08') AS r) x
       WHERE br.code = 'chr' AND NOT isempty(r)
       GROUP BY br.id`,
    );
    expect(Number(rows[0]!.pct)).toBe(24);
    const cheras = d.today.branches.find((b) => b.branchId === branchOf(d, "Cheras"))!;
    expect(cheras).toMatchObject({ bayUsePercent: 24, closed: false });
    for (const b of d.today.branches) {
      expect(b.closed).toBe(false);
      expect(b.bayUsePercent).toBe(Math.round((100 * b.bayMinutesBooked) / b.bayMinutesOpen));
    }
  });

  it("never books a Bay for more of the day than the Branch is open", async () => {
    const d = await read();
    for (const b of [...d.today.branches, ...d.yesterday.branches, ...d.baysAndJobs.branches]) {
      expect(b.bayMinutesBooked).toBeLessThanOrEqual(b.bayMinutesOpen);
    }
    for (const b of d.today.branches) expect(b.bookings).toBeGreaterThan(0);
  });

  it("shows yesterday's takings by Branch and method, with Kota Damansara shut for the Selangor holiday", async () => {
    const d = await read();
    expect(d.yesterday.date).toBe("2026-12-11");
    const { rows } = await pg.owner.query(
      "SELECT 1 FROM closed_date cd JOIN branch br ON br.id = cd.branch_id WHERE br.code = 'kd' AND cd.date = '2026-12-11'",
    );
    expect(rows).toHaveLength(1);
    const kd = d.yesterday.branches.find((b) => b.branchId === branchOf(d, "Kota Damansara"))!;
    expect(kd).toEqual({
      branchId: kd.branchId,
      closed: true,
      bookings: 0,
      jobsCollected: 0,
      bayMinutesBooked: 0,
      bayMinutesOpen: 0,
      bayUsePercent: null,
      takings: [],
      netSen: 0,
    });
    for (const name of ["Cheras", "Old Klang Road"]) {
      const b = d.yesterday.branches.find((x) => x.branchId === branchOf(d, name))!;
      expect(b.closed).toBe(false);
      expect(b.bayUsePercent).toBe(Math.round((100 * b.bayMinutesBooked) / b.bayMinutesOpen));
      expect(total(b.takings, (t) => t.sen)).toBeGreaterThan(0);
      for (const t of b.takings) expect(Number.isInteger(t.sen) && t.sen > 0).toBe(true);
      expect(b.netSen).toBe(total(b.takings, (t) => t.sen));
      for (const t of b.takings) expect(t.paidSen).toBe(t.sen + t.refundedSen);
    }
    expect(d.yesterday.netSen).toBe(total(d.yesterday.branches, (b) => b.netSen) + d.yesterday.noBranch.netSen);
    // nothing has been paid yet this morning
    expect(d.today.branches.flatMap((b) => b.takings)).toEqual([]);
  });

  it("counts this week's no-shows from Monday, with the Deposits kept and none refunded yet", async () => {
    const d = await read();
    expect(d.noShows).toMatchObject({ from: "2026-12-07", to: "2026-12-12" });
    const all = d.noShows.branches;
    expect(all.map((b) => b.branchId).sort()).toEqual(d.branches.map((b) => b.id).sort());
    expect(total(all, (b) => b.noShows)).toBeGreaterThan(0);
    // a Deposit is RM100, and only a no-show keeps one
    for (const b of all) {
      expect(b.depositsKeptSen % (100 * RM)).toBe(0);
      expect(b.depositsKeptSen).toBeLessThanOrEqual(b.noShows * 100 * RM);
      expect(b.depositsRefundedSen).toBe(0);
    }
  });

  it("owes Points at both Companies, at RM0.05 each, with flows both ways", async () => {
    const d = await read();
    const owed = Object.fromEntries(d.pointsOwed.companies.map((c) => [c.code, c]));
    for (const c of Object.values(owed)) {
      expect(c.points).toBeGreaterThan(0);
      expect(c.sen).toBe(c.points * 5);
    }
    expect(Object.keys(owed).sort()).toEqual(["wg_automotives", "wg_detailing"]);
    const flow = (from: string, to: string) => d.crossCompany.flows.find((f) => f.from === from && f.to === to)?.points;
    // Ahmad's 3,650 X5 Points were all spent at WG Detailing
    expect(flow("wg_automotives", "wg_detailing")).toBeGreaterThanOrEqual(3650);
    expect(flow("wg_detailing", "wg_automotives")).toBeGreaterThan(0);
  });

  it("splits a year of revenue by Branch and Service, month on month, to the seed targets", async () => {
    const d = await read();
    expect(d.revenue.months.map((m) => m.month)).toEqual([
      "2025-12",
      ...Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`),
      "2026-12",
    ]);
    const rows = d.revenue.months.flatMap((m) => m.branches);
    near(
      total(rows, (b) => b.sen),
      1_100_000 * RM,
    );
    const jobs = total(rows, (b) => b.jobs);
    near(jobs, 4000);
    const share = (name: string) =>
      total(
        rows.filter((b) => b.branchId === branchOf(d, name)),
        (b) => b.jobs,
      ) / jobs;
    near(share("Cheras"), 0.45);
    near(share("Kota Damansara"), 0.35);
    near(share("Old Klang Road"), 0.2);
    for (const b of rows) expect(total(b.services, (s) => s.sen)).toBe(b.sen);
    for (const m of d.revenue.months) {
      expect(m.sen).toBe(total(m.branches, (b) => b.sen));
      const washed = (s: { services: { code: string; sen: number }[] }) =>
        s.services.find((x) => x.code === "car_wash")?.sen ?? 0;
      expect(washed(m)).toBe(total(m.branches, washed));
      expect(m.services.map((s) => s.sen)).toEqual(m.services.map((s) => s.sen).sort((a, b) => b - a));
    }
    expect(d.revenue.totals.sen).toBe(total(rows, (b) => b.sen));
    for (const b of d.revenue.totals.branches) {
      expect(b.sen).toBe(
        total(
          rows.filter((r) => r.branchId === b.branchId),
          (r) => r.sen,
        ),
      );
    }
  });

  it("shows this month's Bay use per Branch and no Jobs open before the doors do", async () => {
    const d = await read();
    expect(d.baysAndJobs.month).toBe("2026-12");
    for (const b of d.baysAndJobs.branches) {
      expect(b.bayUsePercent).toBe(Math.round((100 * b.bayMinutesBooked) / b.bayMinutesOpen));
      expect(b.bayMinutesBooked).toBeGreaterThan(0);
      expect(b.jobsCollected).toBeGreaterThan(0);
      expect(b.open).toEqual([]);
    }
  });

  it("counts Customers per Tier and lists the top spenders, who have to be Platinum or Black", async () => {
    const d = await read();
    const tiers = d.customers.perTier;
    near(tiers.silver, 312);
    near(tiers.gold, 64);
    near(tiers.platinum, 20);
    expect(tiers.black).toBe(4);
    expect(d.customers.month).toBe("2026-12");
    expect(d.customers.new + d.customers.returning).toBeGreaterThan(0);
    const top = d.customers.top;
    expect(top).toHaveLength(5);
    expect([...top].sort((a, b) => b.paidSen - a.paidSen)).toEqual(top);
    // RM10,000 paid in a year earns at least 10,000 Qualifying Points
    for (const c of top.filter((x) => x.paidSen > 10_000 * RM)) expect(["platinum", "black"]).toContain(c.tier);
    expect(JSON.stringify(d.customers)).not.toMatch(/\+60/);
  });

  it("counts each Customer once this month, as new or returning, however often they came", async () => {
    const d = await read();
    const { rows } = await pg.owner.query<{ new: number; returning: number; visits: number }>(
      `SELECT count(DISTINCT j.customer_id) FILTER (WHERE c.first_job_collected_at >= $1)::int AS new,
         count(DISTINCT j.customer_id) FILTER (WHERE c.first_job_collected_at < $1)::int AS returning,
         count(DISTINCT (j.customer_id, j.branch_id, (j.collected_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date))::int AS visits
       FROM job j JOIN customer c ON c.id = j.customer_id
       WHERE j.collected_at >= $1 AND j.collected_at < $2`,
      ["2026-12-01T00:00:00+08:00", d.asOf],
    );
    const counted = rows[0]!;
    // someone came back twice this month, so visits and Customers differ
    expect(counted.visits).toBeGreaterThan(counted.new + counted.returning);
    expect({ new: d.customers.new, returning: d.customers.returning }).toEqual({
      new: counted.new,
      returning: counted.returning,
    });
  });

  it("counts each Customer who spent one Company's Points at the other once, and values the Points", async () => {
    const { customers, flows } = (await read()).crossCompany;
    const { rows } = await pg.owner.query<{ customers: number; points: string }>(
      `SELECT count(DISTINCT m.customer_id)::int AS customers, sum(-ml.points) AS points
       FROM points_movement m
       JOIN points_movement_lot ml ON ml.movement_id = m.id
       JOIN points_lot l ON l.id = ml.lot_id
       WHERE m.type = 'spend' AND l.company_id <> m.company_id`,
    );
    expect(customers).toBe(rows[0]!.customers);
    expect(customers).toBeGreaterThan(0);
    expect(total(flows, (f) => f.points)).toBe(Number(rows[0]!.points));
    for (const f of flows) expect(f.sen).toBe(f.points * 5);
  });

  it("adds up what is owed at both Companies, in Points and RM", async () => {
    const { totals, companies } = (await read()).pointsOwed;
    expect(totals.points).toBe(total(companies, (c) => c.points));
    expect(totals.sen).toBe(totals.points * 5);
  });

  it("seeds about 3% of the Points issued as expired", async () => {
    const { rows } = await pg.owner.query<{ share: string }>(
      `SELECT sum(-points) FILTER (WHERE type = 'expire')::numeric
         / sum(points) FILTER (WHERE type IN ('earn', 'adjust') AND points > 0) AS share
       FROM points_movement`,
    );
    near(Number(rows[0]!.share), 0.03);
  });

  it("sets yesterday against the middle of the last 8 Fridays the Branch was open", async () => {
    const d = await read();
    const { rows } = await pg.owner.query<{ branch: string; day: string; sen: string }>(
      `SELECT br.id AS branch, d::date::text AS day,
         COALESCE((SELECT sum(CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END) FROM payment p
           WHERE p.branch_id = br.id AND p.status = 'succeeded'
             AND (p.paid_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date = d::date), 0) AS sen
       FROM branch br CROSS JOIN generate_series('2026-10-16'::date, '2026-12-04'::date, '7 days') d
       WHERE NOT EXISTS (SELECT 1 FROM closed_date cd
         WHERE cd.date = d::date AND (cd.branch_id IS NULL OR cd.branch_id = br.id))`,
    );
    const middle = (sens: number[]) => {
      const s = [...sens].sort((a, b) => a - b);
      return Math.round((s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2);
    };
    const over = (now: number, then: number) => Math.round((100 * (now - then)) / then);
    const kd = branchOf(d, "Kota Damansara");
    for (const u of d.usualYesterday.branches) {
      if (u.branchId === kd) {
        expect(u).toEqual({ branchId: kd, sen: null, percent: null, farBelow: false });
        continue;
      }
      const usual = middle(rows.filter((r) => r.branch === u.branchId).map((r) => Number(r.sen)));
      const took = d.yesterday.branches.find((b) => b.branchId === u.branchId)!.netSen;
      expect(u).toEqual({
        branchId: u.branchId,
        sen: usual,
        percent: over(took, usual),
        farBelow: took * 2 < usual,
      });
    }

    // Kota Damansara was shut, so its Fridays stay out of the total
    const open = rows.filter((r) => r.branch !== kd);
    const days = [...new Set(open.map((r) => r.day))].filter((day) => open.filter((r) => r.day === day).length === 2);
    const usual = middle(
      days.map((day) =>
        total(
          open.filter((r) => r.day === day),
          (r) => Number(r.sen),
        ),
      ),
    );
    const took = total(d.yesterday.branches, (b) => b.netSen);
    expect(d.usualYesterday).toMatchObject({ sen: usual, percent: over(took, usual) });
  });

  it("sets the month's finished days against the same days last month, and Bay use against last month's", async () => {
    const d = await read();
    const { rows } = await pg.owner.query<{ branch: string; now: string; then: string }>(
      `SELECT branch_id AS branch, sum(value) FILTER (WHERE day BETWEEN '2026-12-01' AND '2026-12-11') AS now,
         sum(value) FILTER (WHERE day BETWEEN '2026-11-01' AND '2026-11-11') AS "then"
       FROM daily_rollup WHERE branch_id IS NOT NULL AND metric LIKE 'revenue_sen:service:%' GROUP BY 1`,
    );
    const over = (of: typeof rows) => {
      const then = total(of, (r) => Number(r.then));
      return Math.round((100 * (total(of, (r) => Number(r.now)) - then)) / then);
    };
    expect(d.revenue.soFar).toEqual({
      from: "2026-12-01",
      to: "2026-12-11",
      lastFrom: "2026-11-01",
      lastTo: "2026-11-11",
      percent: over(rows),
      branches: d.branches.map((b) => ({ branchId: b.id, percent: over(rows.filter((r) => r.branch === b.id)) })),
    });
    expect(d.baysAndJobs.lastMonth).toBe("2026-11");
    for (const b of d.baysAndJobs.branches) {
      const { rows: nov } = await pg.owner.query<{ pct: string }>(
        `SELECT round(100.0 * sum(value) FILTER (WHERE metric = 'bay_minutes_booked')
           / sum(value) FILTER (WHERE metric = 'bay_minutes_open')) AS pct
         FROM daily_rollup WHERE branch_id = $1 AND day BETWEEN '2026-11-01' AND '2026-11-30'`,
        [b.branchId],
      );
      expect(b.lastMonthBayUsePercent).toBe(Number(nov[0]!.pct));
    }
  });

  it("shows the Showroom: 6 Available, 2 Reserved, 4 Sold and 3 open Enquiries", async () => {
    const d = await read();
    const s = d.showroom;
    expect(s.listings).toEqual({ draft: 0, available: 6, reserved: 2, sold: 4 });
    expect(s.openEnquiries).toBe(3);
    // stock runs RM68,000 to RM420,000
    expect(s.stockValueSen).toBeGreaterThanOrEqual(8 * 68_000 * RM);
    expect(s.stockValueSen).toBeLessThanOrEqual(8 * 420_000 * RM);
    // Ahmad's X5 went in Nov 2025, before the window
    const sold = s.months.filter((m) => m.sales > 0);
    expect(total(sold, (m) => m.sales)).toBe(3);
    expect(s.totals).toEqual({ sales: 3, sen: total(sold, (m) => m.sen) });
    for (const m of sold) {
      expect(m.sen).toBeGreaterThanOrEqual(m.sales * 68_000 * RM);
      expect(m.sen).toBeLessThanOrEqual(m.sales * 420_000 * RM);
    }
  });
});

describe("who sees the dashboard", () => {
  it("refuses every role but the Owner, whatever their Branch", async () => {
    for (const who of ["siewling", "farid", "nadia", "amir", "marcus"]) {
      const res = await dashboard(await signIn(`${who}@example.test`));
      expect(res.status).toBe(403);
      expect(JSON.stringify(await res.json())).not.toContain("bookings");
    }
  });

  it("refuses a club session, no session, and the Owner from another site", async () => {
    const club = await enter(t, "club");
    const ip = freshIp();
    const phone = "+601100001001";
    await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: club, ip });
    const verified = await t.post("club", "/api/club/auth/verify", {
      body: { phone, code: await latestCode(pg.db, phone) },
      cookie: club,
      ip,
    });
    expect(verified.status).toBe(200);
    const ahmad = both(club, sessionCookie(verified));
    expect((await dashboard(both(admin, sessionCookie(verified)))).status).toBe(401);
    expect((await dashboard(ahmad, "club")).status).toBe(403);
    expect((await dashboard(admin)).status).toBe(401);
    expect((await dashboard(cookies.owner, "club")).status).toBe(403);
    expect((await dashboard(cookies.owner, "root")).status).toBe(403);
  });

  it("takes no query fields", async () => {
    const res = await dashboard(cookies.owner, "admin", "?branchId=cbed98d2-6b3f-74bb-8506-86d63b98f91f");
    expect(res.status).toBe(400);
  });
});

// a Walk-in washed, paid by card and given its Points at Kota Damansara, by a returning Customer
async function walkInPaidToday() {
  const { rows } = await pg.owner.query<Record<string, string>>(
    `SELECT br.id AS branch, br.company_id AS company, ba.id AS bay, j.customer_id AS customer, j.vehicle_id AS vehicle,
       j.size_class AS size, s.id AS service
     FROM branch br
     JOIN bay ba ON ba.branch_id = br.id AND ba.code = 'W1'
     JOIN job j ON j.branch_id = br.id
     CROSS JOIN service s
     WHERE br.code = 'kd' AND s.code = 'premium_car_wash'
     ORDER BY j.collected_at LIMIT 1`,
  );
  const w = rows[0]!;
  const range = "[2026-12-12 11:00+08,2026-12-12 11:30+08)";
  const job = (
    await pg.owner.query<{ id: string }>(
      `INSERT INTO job (id, code, branch_id, bay_id, customer_id, vehicle_id, step, size_class, mileage_km, occupied_range, collected_at)
       VALUES (gen_random_uuid(), 'J-TEST-1', $1, $2, $3, $4, 'collected', $5, 52000, $6, '2026-12-12 11:30+08') RETURNING id`,
      [w.branch, w.bay, w.customer, w.vehicle, w.size, range],
    )
  ).rows[0]!.id;
  await pg.owner.query(
    "INSERT INTO bay_claim (id, bay_id, time_range, job_id) VALUES (gen_random_uuid(), $1, $2, $3)",
    [w.bay, range, job],
  );
  const aw = (
    await pg.owner.query<{ id: string }>(
      `INSERT INTO agreed_work (id, job_id, version, status, total_sen, decided_at)
       VALUES (gen_random_uuid(), $1, 1, 'agreed', 4500, '2026-12-12 11:00+08') RETURNING id`,
      [job],
    )
  ).rows[0]!.id;
  await pg.owner.query(
    `INSERT INTO agreed_work_line (id, agreed_work_id, service_id, price_sen, duration_min, tier_discountable)
     VALUES (gen_random_uuid(), $1, $2, 4500, 30, true)`,
    [aw, w.service],
  );
  await pg.owner.query(
    `INSERT INTO payment (id, job_id, company_id, branch_id, kind, channel, method, amount_sen, status, paid_at, source_key)
     VALUES (gen_random_uuid(), $1, $2, $3, 'balance', 'counter', 'credit_card', 4500, 'succeeded', '2026-12-12 11:25+08', 'test:walk-in')`,
    [job, w.company, w.branch],
  );
  await pg.owner.query(
    `INSERT INTO points_movement (id, customer_id, type, category, points, balance_after, company_id, branch_id, at, source_key)
     VALUES (gen_random_uuid(), $1, 'earn', 'job_payment', 45, 45, $2, $3, '2026-12-12 11:30+08', 'test:walk-in')`,
    [w.customer, w.company, w.branch],
  );
}

const moveClock = async (body: Record<string, string>) => {
  const res = await t.post("root", "/api/demo/clock", { body, cookie: root });
  expect(res.status).toBe(200);
};

// a counter payment at Old Klang Road voided with a Manager PIN, then taken again by credit card
async function voidedAndRetakenToday() {
  const { rows } = await pg.owner.query<Record<string, string>>(
    `SELECT br.id AS branch, br.company_id AS company, j.bay_id AS bay, j.customer_id AS customer, j.vehicle_id AS vehicle,
       j.size_class AS size, (SELECT id FROM login ORDER BY id LIMIT 1) AS staff
     FROM branch br JOIN job j ON j.branch_id = br.id
     WHERE br.code = 'okr'
     ORDER BY j.collected_at LIMIT 1`,
  );
  const w = rows[0]!;
  const job = (
    await pg.owner.query<{ id: string }>(
      `INSERT INTO job (id, code, branch_id, bay_id, customer_id, vehicle_id, step, size_class, mileage_km, occupied_range)
       VALUES (gen_random_uuid(), 'J-TEST-2', $1, $2, $3, $4, 'ready', $5, 61000, '[2026-12-12 17:00+08,2026-12-12 19:00+08)')
       RETURNING id`,
      [w.branch, w.bay, w.customer, w.vehicle, w.size],
    )
  ).rows[0]!.id;
  const voided = (
    await pg.owner.query<{ id: string }>(
      `INSERT INTO payment (id, job_id, company_id, branch_id, kind, channel, method, amount_sen, status, paid_at, source_key,
         void_by_login_id, void_approver_login_id, void_reason)
       VALUES (gen_random_uuid(), $1, $2, $3, 'balance', 'counter', 'debit_card', 20000, 'voided', '2026-12-12 19:00+08',
         'test:voided', $4, $4, 'wrong card')
       RETURNING id`,
      [job, w.company, w.branch, w.staff],
    )
  ).rows[0]!.id;
  await pg.owner.query(
    `INSERT INTO payment (id, job_id, company_id, branch_id, kind, channel, method, amount_sen, status, paid_at, source_key,
       replaces_payment_id)
     VALUES (gen_random_uuid(), $1, $2, $3, 'balance', 'counter', 'credit_card', 20000, 'succeeded', '2026-12-12 19:05+08',
       'test:retaken', $4)`,
    [job, w.company, w.branch, voided],
  );
}

// an Available car sold today for its full price, then RM5,000 of it refunded
async function carSoldAndPartlyRefundedToday() {
  const { rows } = await pg.owner.query<Record<string, string | number>>(
    `SELECT l.id AS listing, l.price_sen AS price, co.id AS company,
       (SELECT id FROM customer ORDER BY id LIMIT 1) AS buyer, (SELECT id FROM login ORDER BY id LIMIT 1) AS staff
     FROM listing l CROSS JOIN company co
     WHERE l.status = 'available' AND co.code = 'wg_automotives'
     ORDER BY l.price_sen LIMIT 1`,
  );
  const s = rows[0]!;
  await pg.owner.query("UPDATE listing SET status = 'sold' WHERE id = $1", [s.listing]);
  const sale = (
    await pg.owner.query<{ id: string }>(
      `INSERT INTO car_sale (id, listing_id, buyer_customer_id, price_sen, points_discount, net_sen, points_earned,
         sold_by_login_id, sold_at, status)
       VALUES (gen_random_uuid(), $1, $2, $3, 0, $3, 0, $4, '2026-12-12 15:00+08', 'partly_refunded') RETURNING id`,
      [s.listing, s.buyer, s.price, s.staff],
    )
  ).rows[0]!.id;
  const paid = (
    await pg.owner.query<{ id: string }>(
      `INSERT INTO payment (id, car_sale_id, company_id, kind, channel, method, amount_sen, status, paid_at, source_key)
       VALUES (gen_random_uuid(), $1, $2, 'car_sale', 'showroom', 'bank_transfer', $3, 'succeeded', '2026-12-12 15:00+08',
         'test:car-sale') RETURNING id`,
      [sale, s.company, s.price],
    )
  ).rows[0]!.id;
  await pg.owner.query(
    `INSERT INTO payment (id, car_sale_id, company_id, kind, channel, method, amount_sen, refunds_payment_id, status, paid_at,
       source_key)
     VALUES (gen_random_uuid(), $1, $2, 'refund', 'showroom', 'bank_transfer', 500000, $3, 'succeeded', '2026-12-12 18:00+08',
       'test:car-refund')`,
    [sale, s.company, paid],
  );
  return Number(s.price);
}

let beatDay: Dashboard;

describe("past days from the rollups, today live", () => {
  it("shows voided and replacement payments, and car-sale money under no Branch", async () => {
    await moveClock({ setTo: "2026-12-12T20:30:00+08:00" });
    const start = await read();
    await voidedAndRetakenToday();
    const price = await carSoldAndPartlyRefundedToday();
    const d = await read();

    const okr = d.today.branches.find((b) => b.branchId === branchOf(d, "Old Klang Road"))!;
    expect(okr.takings).toEqual([
      { method: "debit_card", sen: 0, paidSen: 0, refundedSen: 0, voidedSen: 200 * RM, replacementSen: 0 },
      {
        method: "credit_card",
        sen: 200 * RM,
        paidSen: 200 * RM,
        refundedSen: 0,
        voidedSen: 0,
        replacementSen: 200 * RM,
      },
    ]);
    expect(okr.netSen).toBe(200 * RM);
    expect(d.today.noBranch).toEqual({
      takings: [
        {
          method: "bank_transfer",
          sen: price - 5000 * RM,
          paidSen: price,
          refundedSen: 5000 * RM,
          voidedSen: 0,
          replacementSen: 0,
        },
      ],
      netSen: price - 5000 * RM,
    });
    expect(d.today.netSen).toBe(total(d.today.branches, (b) => b.netSen) + price - 5000 * RM);
    expect(start.today.noBranch.takings).toEqual([]);

    // the partly refunded sale still counts, less what went back
    const dec = (x: Dashboard) => x.showroom.months.at(-1)!;
    expect(dec(d).sales).toBe(dec(start).sales + 1);
    expect(dec(d).sen).toBe(dec(start).sen + price - 5000 * RM);
  });

  it("rolls a day up overnight to exactly what it showed live", async () => {
    await walkInPaidToday();
    const before = await read();
    beatDay = before;
    const kd = before.today.branches.find((b) => b.branchId === branchOf(before, "Kota Damansara"))!;
    expect(kd.takings).toEqual([
      { method: "credit_card", sen: 45 * RM, paidSen: 45 * RM, refundedSen: 0, voidedSen: 0, replacementSen: 0 },
    ]);
    expect(kd.jobsCollected).toBe(1);

    await moveClock({ advance: "1d" });
    const after = await read();
    expect(after.asOf).toBe("2026-12-13T12:30:00.000Z");
    expect(after.yesterday).toEqual(before.today);
    // Kota Damansara doesn't open on a Sunday
    const { rows: sunday } = await pg.owner.query(
      "SELECT 1 FROM branch_hours h JOIN branch br ON br.id = h.branch_id WHERE br.code = 'kd' AND h.weekday = 0 AND h.opens_at IS NULL",
    );
    expect(sunday).toHaveLength(1);
    expect(after.today.branches.map((b) => [b.branchId, b.closed])).toEqual(
      after.branches.map((b) => [b.id, b.name === "Kota Damansara"]),
    );
    // still the same week and month, and nothing has happened on the 13th
    expect(after.noShows.branches).toEqual(before.noShows.branches);
    expect(after.revenue.months).toEqual(before.revenue.months);
    expect(after.revenue.totals).toEqual(before.revenue.totals);
    // the day that's now finished joins the comparison
    expect(after.revenue.soFar).toMatchObject({ to: "2026-12-12", lastTo: "2026-11-12" });
    expect(after.crossCompany).toEqual(before.crossCompany);
    expect([after.customers.new, after.customers.returning]).toEqual([
      before.customers.new,
      before.customers.returning,
    ]);
    expect(after.showroom.months).toEqual(before.showroom.months);
  });

  it("rolls a day up only after the other due jobs have written into it", async () => {
    const expired = async () => {
      const { rows } = await pg.owner.query<{ value: string }>(
        "SELECT sum(value) AS value FROM daily_rollup WHERE day = '2026-12-14' AND branch_id IS NULL AND metric = 'points_expired'",
      );
      return Number(rows[0]?.value ?? 0);
    };
    // as if a Lot ran out at 00:05 on Monday, written by a job that runs in the same pass as the rollups
    recordNext = () =>
      pg.owner.query(
        `INSERT INTO points_movement (id, customer_id, type, category, points, balance_after, company_id, at, source_key)
         SELECT gen_random_uuid(), c.id, 'expire', 'scheduled_expiry', -50, 0, co.id, '2026-12-14 00:05+08', 'test:expiry'
         FROM customer c CROSS JOIN company co WHERE co.code = 'wg_detailing' ORDER BY c.id LIMIT 1`,
      );
    await moveClock({ setTo: "2026-12-16T20:30:00+08:00" });
    expect(recordNext).toBeUndefined();
    expect(await expired()).toBe(50);
  });

  it("still makes sense at beat 10, a week on from story day", async () => {
    await moveClock({ setTo: "2026-12-19T20:30:00+08:00" });
    const d = await read();
    expect(d.asOf).toBe("2026-12-19T12:30:00.000Z");
    expect([d.today.date, d.yesterday.date]).toEqual(["2026-12-19", "2026-12-18"]);
    expect(d.noShows).toMatchObject({ from: "2026-12-14", to: "2026-12-19" });
    for (const b of d.today.branches) expect(b.bayMinutesOpen).toBeGreaterThan(0);

    // story day was rolled up a week ago and still holds what it showed live that evening
    const { rows } = await pg.owner.query<{
      branch_id: string | null;
      company_id: string;
      metric: string;
      value: string;
    }>("SELECT branch_id, company_id, metric, value FROM daily_rollup WHERE day = '2026-12-12'");
    const key = (r: { branchId: string | null; companyId: string; metric: string }) =>
      `${r.branchId}|${r.companyId}|${r.metric}`;
    const rolled = new Map(
      rows.map((r) => [key({ branchId: r.branch_id, companyId: r.company_id, metric: r.metric }), Number(r.value)]),
    );
    const live = await liveDay(pg.db, "2026-12-12");
    expect(rolled).toEqual(new Map(live.map((r) => [key(r), r.value])));
    const kd = branchOf(d, "Kota Damansara");
    expect(rolled.get(`${kd}|${live.find((r) => r.branchId === kd)!.companyId}|payments_sen:method:credit_card`)).toBe(
      45 * RM,
    );

    // nothing has been collected since, so this month's revenue is story day's, the walk-in included
    expect(d.revenue.months.at(-1)).toEqual(beatDay.revenue.months.at(-1));
    const kdDec = d.revenue.months.at(-1)!.branches.find((b) => b.branchId === kd)!;
    expect(kdDec.services.find((s) => s.code === "premium_car_wash")!.sen).toBeGreaterThanOrEqual(45 * RM);
    expect(d.showroom.months.at(-1)).toEqual(beatDay.showroom.months.at(-1));
  });

  it("has no month so far to compare on the 1st, and clamps to a shorter month before", async () => {
    await moveClock({ setTo: "2027-01-01T09:00:00+08:00" });
    expect((await read()).revenue.soFar).toBeNull();
    await moveClock({ setTo: "2027-03-31T09:00:00+08:00" });
    expect((await read()).revenue.soFar).toMatchObject({
      from: "2027-03-01",
      to: "2027-03-30",
      lastFrom: "2027-02-01",
      lastTo: "2027-02-28",
    });
  }, 20_000);
});
