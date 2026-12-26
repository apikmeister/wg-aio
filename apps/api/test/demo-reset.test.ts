import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { createClock } from "../src/clock.js";
import { createDemoReset } from "../src/demo/reset.js";
import { RUN_DUE_LOCK } from "../src/due/runner.js";
import { useDb } from "./db.js";
import { DEMO } from "./demo-support.js";
import { config } from "./support.js";

const pg = useDb();

const STORY_START = new Date("2026-12-12T00:00:00Z");
const AHMAD = "+601100001001";
const TAN = "+601100001002";
const FARAH = "+601100001006";
const AHMAD_LOGIN_SQL = "SELECT id FROM login WHERE phone = $1 AND customer_id IS NOT NULL";

let realNow = new Date("2026-12-06T04:00:00Z");
const reset = () =>
  createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => realNow,
  });

const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await pg.owner.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0]!;

// a fingerprint of every row, leaving out the columns that record when it was written
async function rowHashes() {
  const tables = await q<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'demo_state' ORDER BY 1",
  );
  const out: Record<string, string> = {};
  for (const { name } of tables) {
    const row = await one<{ h: string | null }>(
      `SELECT md5(string_agg(r, '|' ORDER BY r)) AS h FROM (
         SELECT (to_jsonb(t) - 'created_at' - 'updated_at' - 'real_at' - 'seeded_at')::text AS r FROM "${name}" t
       ) x`,
    );
    out[name] = row.h ?? "empty";
  }
  return out;
}

describe("Reset demo", () => {
  let service: ReturnType<typeof reset>;
  let first: Awaited<ReturnType<typeof service>>;

  beforeAll(async () => {
    service = reset();
    first = await service({ clientIp: "203.0.113.7" });
  }, 120_000);

  it("succeeds and passes every check", () => {
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.now).toEqual(STORY_START);
    const status = Object.fromEntries(first.checks.map((c) => [c.name, c.status]));
    expect(status).toEqual({
      "Ahmad starts at Gold with 3,460 Points": "passed",
      "Bay G2 is free for Ahmad at 10:00": "passed",
      "Ahmad's Civic bill and online payment": "passed",
      "Ahmad earns Points and moves up to Platinum": "passed",
      "Ahmad's Points can be spent a week later": "passed",
      "A missed Booking in Bay F1 becomes a no-show": "passed",
      "An overrunning Job pushes the next Booking back": "passed",
      "A Walk-in moves into the freed Bay": "passed",
      "Rajesh hears his Points are about to expire": "passed",
      "Farah's Points stay frozen during her Refund Request": "passed",
      "Tan isn't a Customer yet": "passed",
      "Tan's C200 sale earns her Pending Points": "passed",
      "Points earned at one Company are spent at the other": "passed",
      "The background history adds up": "passed",
    });
  });

  it("sets the Demo Clock to Sat 12 Dec 2026, 08:00 MYT", async () => {
    const clock = createClock({ db: pg.db, demoMode: true, realNow: () => realNow });
    expect(await clock.now()).toEqual(STORY_START);
    // and it keeps running from there
    const later = createClock({ db: pg.db, demoMode: true, realNow: () => new Date(realNow.getTime() + 60_000) });
    expect(await later.now()).toEqual(new Date(STORY_START.getTime() + 60_000));
  });

  it("audits itself", async () => {
    const row = await one<{ n: number; demo_at: Date }>(
      "SELECT count(*)::int AS n, max(demo_at) AS demo_at FROM audit_log WHERE action = 'demo.reset'",
    );
    expect(row.n).toBe(1);
    expect(row.demo_at).toEqual(STORY_START);
  });

  it("starts Ahmad on Gold with 9,140 Qualifying, 3,460 spendable and nothing Pending", async () => {
    const c = await one<{ id: string; tier: string }>("SELECT id, tier FROM customer WHERE phone = $1", [AHMAD]);
    expect(c.tier).toBe("gold");
    const lots = await one<{ spendable: number; pending: number; qualifying: number; soonest: Date }>(
      `SELECT
         sum(remaining) FILTER (WHERE available_at <= $2 AND expires_at > $2 AND status = 'available')::int AS spendable,
         COALESCE(sum(remaining) FILTER (WHERE available_at > $2), 0)::int AS pending,
         sum(amount) FILTER (WHERE qualifying AND earned_at > $2::timestamptz - interval '12 months')::int AS qualifying,
         min(expires_at) FILTER (WHERE remaining > 0 AND status = 'available') AS soonest
       FROM points_lot WHERE customer_id = $1`,
      [c.id, STORY_START],
    );
    expect(lots).toMatchObject({ spendable: 3460, pending: 0, qualifying: 9140 });
    // the soonest-expiring Lot runs out in Jan 2028
    expect(lots.soonest.toISOString().slice(0, 7)).toBe("2028-01");
    const cached = await one(
      "SELECT points_balance, points_pending, qualifying_points_12m FROM customer WHERE id = $1",
      [c.id],
    );
    expect(cached).toEqual({ points_balance: 3460, points_pending: 0, qualifying_points_12m: 9140 });
  });

  it("has his X5's Automotives Points fully spent at WG Detailing", async () => {
    const row = await one<{ amount: number; remaining: number; spent_at_detailing: number }>(
      `SELECT l.amount, l.remaining,
         (SELECT sum(-ml.points)::int FROM points_movement_lot ml JOIN points_movement m ON m.id = ml.movement_id
            JOIN company mc ON mc.id = m.company_id WHERE ml.lot_id = l.id AND mc.code = 'wg_detailing') AS spent_at_detailing
       FROM points_lot l JOIN customer c ON c.id = l.customer_id JOIN company co ON co.id = l.company_id
       WHERE c.phone = $1 AND co.code = 'wg_automotives'`,
      [AHMAD],
    );
    expect(row).toEqual({ amount: 3650, remaining: 0, spent_at_detailing: 3650 });
  });

  it("leaves Tan Mei Ling out until she buys her car", async () => {
    expect(await q("SELECT 1 FROM customer WHERE phone = $1", [TAN])).toHaveLength(0);
  });

  it("freezes Farah's 1,050-Point Lot behind an open Refund Request", async () => {
    const lots = await q(
      `SELECT l.amount, l.remaining, l.status FROM points_lot l JOIN customer c ON c.id = l.customer_id WHERE c.phone = $1`,
      [FARAH],
    );
    expect(lots).toEqual([{ amount: 1050, remaining: 1050, status: "frozen" }]);
    const refunds = await q(
      `SELECT r.status, r.amount_sen, r.is_full, (r.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS raised,
         (SELECT sum(p.amount_sen)::int FROM payment p WHERE p.status = 'succeeded'
            AND ((p.job_id = j.id AND p.kind = 'balance') OR (p.booking_id = j.booking_id AND p.kind = 'deposit'))) AS paid
       FROM refund_request r JOIN job j ON j.id = r.job_id
       JOIN customer c ON c.id = j.customer_id WHERE c.phone = $1`,
      [FARAH],
    );
    // the whole RM1,050 she paid, Deposit included
    expect(refunds).toEqual([
      { status: "open", amount_sen: 105000, is_full: true, raised: "2026-12-03", paid: 105000 },
    ]);
  });

  it("leaves Bay G2 at Cheras free from 10:00 to 20:30", async () => {
    const claims = await q(
      `SELECT 1 FROM bay_claim bc JOIN bay b ON b.id = bc.bay_id JOIN branch br ON br.id = b.branch_id
       WHERE br.name->>'en' = 'Cheras' AND b.code = 'G2'
         AND bc.time_range && tstzrange('2026-12-12 10:00+08', '2026-12-12 20:30+08')`,
    );
    expect(claims).toHaveLength(0);
  });

  it("fills the background to the targets, within 5%", async () => {
    const t = await one<Record<string, number>>(
      `SELECT
         (SELECT count(*) FROM customer)::int AS customers,
         (SELECT count(*) FROM vehicle WHERE NOT is_stock)::int AS vehicles,
         (SELECT count(*) FROM job WHERE collected_at >= '2025-12-13 00:00+08' AND collected_at < '2026-12-12 00:00+08')::int AS jobs,
         (SELECT sum(amount_sen) FROM payment p JOIN company co ON co.id = p.company_id
            WHERE co.code = 'wg_detailing' AND paid_at >= '2025-12-13 00:00+08' AND paid_at < '2026-12-12 00:00+08')::float AS revenue_sen,
         (SELECT count(*) FILTER (WHERE status = 'no_show')::float / count(*) FROM booking) AS no_show_rate,
         (SELECT count(*) FROM login WHERE customer_id IS NOT NULL)::float / (SELECT count(*) FROM customer) AS claimed,
         (SELECT count(*) FILTER (WHERE channel = 'online')::float / count(*) FROM payment WHERE kind = 'deposit') AS online_deposits,
         (SELECT count(*) FILTER (WHERE method = 'duitnow_qr')::float / count(*) FROM payment WHERE channel = 'counter') AS duitnow`,
    );
    const near = (value: number, target: number) => expect(Math.abs(value - target)).toBeLessThanOrEqual(target * 0.05);
    near(t.customers!, 400);
    near(t.vehicles!, 600);
    near(t.jobs!, 4000);
    near(t.revenue_sen!, 110_000_000);
    near(t.no_show_rate!, 0.06);
    near(t.claimed!, 0.7);
    near(t.online_deposits!, 0.3);
    near(t.duitnow!, 0.55);

    const tiers = Object.fromEntries(
      (await q<{ tier: string; n: number }>("SELECT tier, count(*)::int AS n FROM customer GROUP BY tier")).map((r) => [
        r.tier,
        r.n,
      ]),
    );
    near(tiers.silver!, 312);
    near(tiers.gold!, 64);
    near(tiers.platinum!, 20);
    expect(tiers.black).toBe(4);

    const branches = await q<{ name: string; share: number }>(
      `SELECT br.name->>'en' AS name, count(*)::float / sum(count(*)) OVER () AS share FROM job j JOIN branch br ON br.id = j.branch_id
       WHERE collected_at >= '2025-12-13 00:00+08' AND collected_at < '2026-12-12 00:00+08' GROUP BY 1`,
    );
    const share = Object.fromEntries(branches.map((b) => [b.name, b.share]));
    near(share["Cheras"]!, 0.45);
    near(share["Kota Damansara"]!, 0.35);
    near(share["Old Klang Road"]!, 0.2);

    const points = await one<{ issued: number; expired: number }>(
      `SELECT sum(points) FILTER (WHERE points > 0)::float AS issued,
         sum(-points) FILTER (WHERE type = 'expire')::float AS expired FROM points_movement`,
    );
    near(points.expired / points.issued, 0.03);

    const flows = await q(
      `SELECT DISTINCT lc.code AS from_company, mc.code AS to_company FROM points_movement m
       JOIN points_movement_lot ml ON ml.movement_id = m.id JOIN points_lot l ON l.id = ml.lot_id
       JOIN company lc ON lc.id = l.company_id JOIN company mc ON mc.id = m.company_id
       WHERE m.type = 'spend' AND l.company_id <> m.company_id ORDER BY 1`,
    );
    expect(flows).toEqual([
      { from_company: "wg_automotives", to_company: "wg_detailing" },
      { from_company: "wg_detailing", to_company: "wg_automotives" },
    ]);
  });

  it("keeps every Customer's Qualifying Points inside their Tier", async () => {
    const off = await q(
      `SELECT name, tier, qualifying_points_12m FROM customer WHERE tier <> 'black' AND NOT (
         (tier = 'silver' AND qualifying_points_12m < 3000) OR
         (tier = 'gold' AND qualifying_points_12m BETWEEN 3000 AND 9999) OR
         (tier = 'platinum' AND qualifying_points_12m BETWEEN 10000 AND 29999))`,
    );
    expect(off).toEqual([]);
  });

  it("has its Enquiries asked in the two days before the story starts", async () => {
    const asked = await q<{ at: string }>(
      "SELECT created_at AS at FROM enquiry WHERE created_at BETWEEN '2026-12-10T08:00:00+08:00' AND '2026-12-12T08:00:00+08:00'",
    );
    expect(new Set(asked.map((e) => String(e.at))).size).toBe(3);
  });

  it("uses only fake phones and example.test emails", async () => {
    const phones = await q<{ phone: string }>(
      "SELECT phone FROM customer UNION ALL SELECT phone FROM login UNION ALL SELECT phone FROM branch UNION ALL SELECT phone FROM enquiry",
    );
    for (const { phone } of phones) expect(phone).toMatch(/^\+60110000\d{4}$/);
    const emails = await q<{ email: string }>("SELECT email FROM login WHERE email IS NOT NULL");
    for (const { email } of emails) expect(email).toMatch(/@example\.test$/);
  });

  it("gives every Branch a map link for its Directions button", async () => {
    const branches = await q<{ code: string; map_url: string | null }>(
      "SELECT code, map_url FROM branch ORDER BY code",
    );
    expect(branches.map((b) => b.code)).toEqual(["chr", "kd", "okr"]);
    for (const b of branches)
      expect(b.map_url, b.code).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=./);
  });

  it("fills about 80 Dev Inbox messages from the last 5 days and 900 audit entries from the last 7", async () => {
    const inbox = await one<{ n: number; rajesh: number }>(
      `SELECT count(*)::int AS n,
         count(*) FILTER (WHERE to_address = '+601100001004' AND event = 'points.expiring')::int AS rajesh
       FROM dev_inbox_message`,
    );
    expect(Math.abs(inbox.n - 80)).toBeLessThanOrEqual(4);
    expect(inbox.rajesh).toBe(1);
    const recent = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM dev_inbox_message WHERE sent_at >= $1::timestamptz - interval '5 days' AND sent_at <= $1",
      [STORY_START],
    );
    expect(recent.n).toBe(inbox.n - 1);
    const audit = await one<{ n: number; latest: Date; earliest: Date }>(
      "SELECT count(*)::int AS n, min(demo_at) AS earliest, max(demo_at) AS latest FROM audit_log WHERE action <> 'demo.reset'",
    );
    expect(Math.abs(audit.n - 900)).toBeLessThanOrEqual(45);
    expect(audit.earliest.getTime()).toBeGreaterThanOrEqual(STORY_START.getTime() - 7 * 86_400_000);
    expect(audit.latest.getTime()).toBeLessThanOrEqual(STORY_START.getTime());
  });

  it("rings the Club bell for the last month's Bookings and ready cars, the older ones already read", async () => {
    const bell = await one<{
      n: number;
      booked: number;
      ready: number;
      outsiders: number;
      late: number;
      early: number;
    }>(
      `SELECT count(*)::int AS n,
         count(*) FILTER (WHERE n.event = 'booking.confirmed')::int AS booked,
         count(*) FILTER (WHERE n.event = 'job.ready')::int AS ready,
         count(*) FILTER (WHERE l.id IS NULL)::int AS outsiders,
         count(*) FILTER (WHERE n.created_at > $1)::int AS late,
         count(*) FILTER (WHERE n.created_at < $1::timestamptz - interval '30 days')::int AS early
       FROM notification n LEFT JOIN login l ON l.customer_id = n.customer_id`,
      [STORY_START],
    );
    expect(bell.booked).toBeGreaterThan(0);
    expect(bell.ready).toBeGreaterThan(0);
    expect(bell).toMatchObject({ outsiders: 0, late: 0, early: 0 });
    const unreadOld = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM notification WHERE read_at IS NULL AND created_at < $1::timestamptz - interval '1 day'",
      [STORY_START],
    );
    expect(unreadOld.n).toBe(0);
    const rajesh = await one<{ params: { points: number; daysBefore: number } }>(
      `SELECT n.params FROM notification n JOIN customer c ON c.id = n.customer_id
       WHERE c.phone = '+601100001004' AND n.event = 'points.expiring'`,
    );
    expect(rajesh.params).toMatchObject({ points: 400, daysBefore: 30 });
  });

  it("leaves Siew Ling's +800 Adjustment Request waiting for the Owner", async () => {
    const rows = await q(
      `SELECT a.points, a.category, a.status, l.staff_display_name AS by, a.created_at < $1 AS before_start
       FROM adjustment_request a JOIN login l ON l.id = a.requested_by_login_id`,
      [STORY_START],
    );
    expect(rows).toEqual([
      { points: 800, category: "compensation", status: "pending", by: "Siew Ling", before_start: true },
    ]);
  });

  it("rebuilds the daily rollups for every day before today", async () => {
    const days = await one<{ last: string; today: number }>(
      `SELECT max(day)::text AS last, count(*) FILTER (WHERE day >= '2026-12-12')::int AS today FROM daily_rollup`,
    );
    expect(days).toEqual({ last: "2026-12-11", today: 0 });

    const byMethod = await q(
      `SELECT br.name->>'en' AS name, p.method::text, sum(p.amount_sen)::int AS sen FROM payment p JOIN branch br ON br.id = p.branch_id
       WHERE p.status = 'succeeded' AND (p.paid_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date = '2026-12-11'
       GROUP BY 1, 2 ORDER BY 1, 2`,
    );
    const rolled = await q(
      `SELECT br.name->>'en' AS name, substr(r.metric, 21) AS method, r.value::int AS sen FROM daily_rollup r JOIN branch br ON br.id = r.branch_id
       WHERE r.day = '2026-12-11' AND r.metric LIKE 'payments_sen:method:%' ORDER BY 1, 2`,
    );
    expect(byMethod.length).toBeGreaterThan(0);
    expect(rolled).toEqual(byMethod);

    const jobs = await one<{ raw: number; rolled: number; all_branches: number }>(
      `SELECT
         (SELECT count(*)::int FROM job WHERE collected_at >= '2026-12-01 00:00+08' AND collected_at < '2026-12-12 00:00+08') AS raw,
         (SELECT sum(value)::int FROM daily_rollup WHERE metric = 'jobs' AND branch_id IS NOT NULL AND day >= '2026-12-01') AS rolled,
         (SELECT sum(value)::int FROM daily_rollup WHERE metric = 'jobs' AND branch_id IS NULL AND day >= '2026-12-01') AS all_branches`,
    );
    expect(jobs.rolled).toBe(jobs.raw);
    expect(jobs.all_branches).toBe(jobs.raw);
  });

  it("shares each Job's payments across its services to the sen", async () => {
    const off = await q(
      `WITH paid AS (
         SELECT (j.collected_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day, j.branch_id,
           sum(CASE WHEN p.kind = 'refund' THEN -p.amount_sen ELSE p.amount_sen END) AS sen
         FROM job j JOIN payment p ON p.status = 'succeeded'
           AND (p.job_id = j.id OR (j.booking_id IS NOT NULL AND p.booking_id = j.booking_id))
         WHERE j.collected_at < '2026-12-12 00:00+08'
         GROUP BY 1, 2
       ), rolled AS (
         SELECT day, branch_id, sum(value) AS sen FROM daily_rollup
         WHERE metric LIKE 'revenue_sen:service:%' AND branch_id IS NOT NULL GROUP BY 1, 2
       )
       SELECT p.day, p.sen AS paid, r.sen AS rolled FROM paid p
       FULL JOIN rolled r ON r.day = p.day AND r.branch_id = p.branch_id
       WHERE p.sen IS DISTINCT FROM r.sen`,
    );
    expect(off).toEqual([]);
  });

  it("gives every collected Job the history a real visit leaves", async () => {
    const off = await q(
      `SELECT j.id FROM job j
       LEFT JOIN job_event e ON e.job_id = j.id
       WHERE j.step = 'collected'
       GROUP BY j.id, j.assigned_detailer_id, j.collected_at
       HAVING count(e.id) <> 7
         OR array_agg(coalesce(e.data->>'step', e.kind::text) ORDER BY coalesce(e.data->>'step', e.kind::text))
            <> ARRAY['assign','checked_in','collected','in_progress','qc','qc_pass','ready']
         OR bool_or(e.kind = 'assign' AND e.data->>'detailerLoginId' <> j.assigned_detailer_id::text)
         OR max(e.at) <> j.collected_at`,
    );
    expect(off).toEqual([]);
  });

  it("loads the very same rows every time", async () => {
    const before = await rowHashes();
    realNow = new Date(realNow.getTime() + 5 * 60_000);
    const again = await service({ clientIp: "203.0.113.7" });
    expect(again.ok).toBe(true);
    expect(await rowHashes()).toEqual(before);
  }, 120_000);
});

describe("Reset demo with a wrong seed number", () => {
  it("fails, names the check and changes nothing", async () => {
    const before = await rowHashes();
    // stands in for a seed bug that puts Ahmad 20 Points off
    await pg.owner.query(
      `CREATE FUNCTION spoil() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN NEW.points_balance := NEW.points_balance + 20; RETURN NEW; END $$`,
    );
    await pg.owner.query(
      `CREATE TRIGGER spoil BEFORE INSERT ON customer FOR EACH ROW WHEN (NEW.phone = '${AHMAD}') EXECUTE FUNCTION spoil()`,
    );
    try {
      expect(await reset()({})).toEqual({ ok: false, failedCheck: "Ahmad starts at Gold with 3,460 Points" });
    } finally {
      await pg.owner.query("DROP TRIGGER spoil ON customer");
      await pg.owner.query("DROP FUNCTION spoil()");
    }
    expect(await rowHashes()).toEqual(before);
  }, 120_000);
});

describe("the Reset demo login", () => {
  const asResetLogin = async (sql: string) => {
    const client = new Client({ connectionString: pg.resetUrl });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };

  it("can't rewrite history or change the schema, but resets fine", async () => {
    await expect(asResetLogin("UPDATE audit_log SET action = 'x'")).rejects.toThrow(/permission denied/);
    await expect(asResetLogin("DELETE FROM points_movement")).rejects.toThrow(/permission denied/);
    await expect(asResetLogin("DROP TABLE audit_log")).rejects.toThrow(/must be owner/);
    await expect(asResetLogin("CREATE TABLE extra (id int)")).rejects.toThrow(/permission denied/);
    await expect(asResetLogin("CREATE ROLE sneaky")).rejects.toThrow(/permission denied/);
    // once it has switched to the app's role, not even a truncate
    await expect(asResetLogin("BEGIN; SET LOCAL ROLE wg_app; TRUNCATE audit_log")).rejects.toThrow(/permission denied/);
    expect((await reset()({})).ok).toBe(true);
  }, 120_000);
});

describe("Reset demo and who stays signed in", () => {
  it("keeps sessions of seeded Logins and the access tokens, and drops the rest", async () => {
    const service = reset();
    await service({});
    const [{ id: ahmadLogin }] = (await pg.owner.query<{ id: string }>(AHMAD_LOGIN_SQL, [AHMAD])).rows as [
      { id: string },
    ];
    const stranger = randomUUID();
    await pg.owner.query(
      "INSERT INTO login (id, phone, ui_language, staff_active) VALUES ($1, '+601100009999', 'en', false)",
      [stranger],
    );
    const until = new Date(realNow.getTime() + 86_400_000);
    for (const [login, hash] of [
      [ahmadLogin, "\\x01"],
      [stranger, "\\x02"],
    ] as const) {
      await pg.owner.query(
        "INSERT INTO session (id, token_hash, login_id, site, last_seen_at, expires_at) VALUES ($1, $2, $3, 'club', $4, $5)",
        [randomUUID(), hash, login, realNow, until],
      );
    }
    await pg.owner.query(
      "INSERT INTO access_token (token_hash, site, access_code_hash, expires_at) VALUES ('\\x03', 'root', 'x', $1)",
      [until],
    );

    await service({});
    const sessions = await q<{ login_id: string }>("SELECT login_id FROM session");
    expect(sessions).toEqual([{ login_id: ahmadLogin }]);
    expect(await q("SELECT 1 FROM login WHERE id = $1", [stranger])).toHaveLength(0);
    expect(await q("SELECT 1 FROM access_token")).toHaveLength(1);
  }, 120_000);
});

describe("Reset demo and due jobs", () => {
  it("holds the run-due lock while it works", async () => {
    // a lock on customer stops the reset at its truncate, part way through
    const blocker = await pg.owner.connect();
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE customer IN ACCESS EXCLUSIVE MODE");
    const running = reset()({});
    let lockFree: boolean | undefined;
    try {
      for (let waited = 0; waited < 60_000; waited += 50) {
        const stuck = await q(
          "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND usename = 'wg_demo_reset' AND wait_event_type = 'Lock'",
        );
        if (stuck.length) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      lockFree = (await one<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock($1) AS ok", [RUN_DUE_LOCK])).ok;
    } finally {
      await blocker.query("COMMIT");
      blocker.release();
    }
    expect(lockFree).toBe(false);
    expect((await running).ok).toBe(true);
  }, 120_000);
});
