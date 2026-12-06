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
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();

let resetService: DemoReset;
const bucket = memoryStorage();
// the real due jobs, so a clock move rolls up the days it passes
const t = demoApp(pg, {}, (d) => ({
  demoReset: (ctx) => resetService(ctx),
  storage: bucket.storage,
  runDue: createDueRunner(pg.appPool, dueJobs({ db: d.db, clock: d.clock, storage: bucket.storage, audit: d.audit })),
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
    realNow: () => t.now(),
  });
  root = await enter(t, "root");
  admin = await enter(t, "admin");
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root });
  expect(res.status).toBe(200);
  cookies.owner = await signIn("owner@example.test");
}, 120_000);

describe("the Owner dashboard at 08:30 on story day", () => {
  it("shows today's Bookings and Bay use at Cheras, straight from the board", async () => {
    const d = await read();
    expect(d.asOf).toBe("2026-12-12T00:30:00.000Z");
    expect(d.today.date).toBe("2026-12-12");
    const cheras = d.today.branches.find((b) => b.branchId === branchOf(d, "Cheras"))!;
    // W1 30+60+30, W2 60, G1 180+210, F1 210 minutes; five Bays open 10:00 to 21:00
    expect(cheras).toMatchObject({ bookings: 7, bayMinutesBooked: 780, bayMinutesOpen: 5 * 660 });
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
    const kd = d.yesterday.branches.find((b) => b.branchId === branchOf(d, "Kota Damansara"))!;
    expect(kd).toEqual({
      branchId: kd.branchId,
      bookings: 0,
      jobsCollected: 0,
      bayMinutesBooked: 0,
      bayMinutesOpen: 0,
      takings: [],
    });
    for (const name of ["Cheras", "Old Klang Road"]) {
      const b = d.yesterday.branches.find((x) => x.branchId === branchOf(d, name))!;
      expect(total(b.takings, (t) => t.sen)).toBeGreaterThan(0);
      for (const t of b.takings) expect(Number.isInteger(t.sen) && t.sen > 0).toBe(true);
    }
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
    const flow = (from: string, to: string) => d.pointsOwed.flows.find((f) => f.from === from && f.to === to)?.points;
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
  });

  it("shows this month's Bay use per Branch and no Jobs open before the doors do", async () => {
    const d = await read();
    expect(d.baysAndJobs.month).toBe("2026-12");
    for (const b of d.baysAndJobs.branches) {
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

  it("shows WG Club Points issued, spent and expired, and what is still owed in RM", async () => {
    const d = await read();
    const { sinceStart, outstanding } = d.club;
    near(sinceStart.expired / sinceStart.issued, 0.03);
    expect(sinceStart.spent).toBeGreaterThan(0);
    expect(outstanding.points).toBe(total(d.pointsOwed.companies, (c) => c.points));
    expect(outstanding.sen).toBe(outstanding.points * 5);
    expect(d.club.thisMonth.issued).toBeGreaterThan(0);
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

describe("past days from the rollups, today live", () => {
  it("rolls a day up overnight to exactly what it showed live", async () => {
    await moveClock({ setTo: "2026-12-12T20:30:00+08:00" });
    await walkInPaidToday();
    const before = await read();
    const kd = before.today.branches.find((b) => b.branchId === branchOf(before, "Kota Damansara"))!;
    expect(kd.takings).toEqual([{ method: "credit_card", sen: 45 * RM }]);
    expect(kd.jobsCollected).toBe(1);

    await moveClock({ advance: "1d" });
    const after = await read();
    expect(after.asOf).toBe("2026-12-13T12:30:00.000Z");
    expect(after.yesterday).toEqual(before.today);
    // still the same week and month, and nothing has happened on the 13th
    expect(after.noShows.branches).toEqual(before.noShows.branches);
    expect(after.revenue).toEqual(before.revenue);
    expect(after.pointsOwed.flows).toEqual(before.pointsOwed.flows);
    expect(after.club.thisMonth).toEqual(before.club.thisMonth);
    expect(after.club.sinceStart).toEqual(before.club.sinceStart);
    expect([after.customers.new, after.customers.returning]).toEqual([
      before.customers.new,
      before.customers.returning,
    ]);
    expect(after.showroom.months).toEqual(before.showroom.months);
  });
});
