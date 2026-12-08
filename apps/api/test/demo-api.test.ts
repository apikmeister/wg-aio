import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALL_CACHE_TAGS } from "@wg/contract";
import { createCacheRefresher } from "../src/cache.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { DAY, freshIp, meOf, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();
const STORY_START = "2026-12-12T00:00:00.000Z";

let web: Awaited<ReturnType<typeof startFakeWeb>>;
let dueRuns = 0;
let resetService: DemoReset;
const bucket = memoryStorage();
const t = demoApp(pg, {}, () => ({
  runDue: async () => {
    dueRuns++;
    return "done";
  },
  demoReset: (ctx) => resetService(ctx),
  cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }),
  storage: bucket.storage,
}));
// the time the public site reads, as a refresh arrives
const publicClock = async () => {
  const res = await t.get("root", "/api/public/clock", { cookie: root });
  return ((await res.json()) as { now: string }).now;
};

type Persona = {
  kind: string;
  id: string;
  name: string;
  phone?: string;
  identifier?: string;
  password?: string;
  enabled?: boolean;
};
const personas = async (site: "club" | "admin", cookie: string) => {
  const res = await t.get("root", `/api/demo/personas?site=${site}`, { cookie });
  expect(res.status).toBe(200);
  return ((await res.json()) as { personas: Persona[] }).personas;
};
const clockNow = async () => (await t.deps().clock.now()).toISOString();

let root: string;
let club: string;
let admin: string;

afterAll(() => web.stop());

beforeAll(async () => {
  web = await startFakeWeb();
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    realNow: () => t.now(),
  });
  root = await enter(t, "root");
  club = await enter(t, "club");
  admin = await enter(t, "admin");
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root });
  expect(res.status).toBe(200);
}, 120_000);

describe("persona cards", () => {
  it("lists every staff persona with the demo password and a made-up name", async () => {
    const staff = await personas("admin", root);
    expect(staff).toHaveLength(20);
    expect(staff.every((p) => p.kind === "staff" && p.password === DEMO.personaPassword)).toBe(true);
    expect(staff.every((p) => p.identifier!.endsWith("@example.test"))).toBe(true);
    const owner = staff.find((p) => p.name === "Owner (demo)");
    expect(owner).toMatchObject({ role: "owner", branch: null });
    expect(staff.find((p) => p.name === "Siew Ling")).toMatchObject({
      role: "branch_manager",
      branch: { code: "chr", name: "Cheras" },
    });
  });

  it("lists the six Customer personas, Tan's card off until she exists", async () => {
    const customers = await personas("club", root);
    expect(customers.map((p) => [p.name, p.phone, p.enabled])).toEqual([
      ["Ahmad Rizal", "+601100001001", true],
      ["Tan Mei Ling", "+601100001002", false],
      ["Nurul Huda", "+601100001003", true],
      ["Rajesh Kumar", "+601100001004", true],
      ["Lim Wei Ken", "+601100001005", true],
      ["Farah Aziz", "+601100001006", true],
    ]);
  });

  it("refuses a site that has no sign-in page, and unknown fields", async () => {
    expect((await t.get("root", "/api/demo/personas?site=root", { cookie: root })).status).toBe(400);
    expect((await t.get("root", "/api/demo/personas?site=club&x=1", { cookie: root })).status).toBe(400);
  });

  it("signs a staff persona in through the real sign-in", async () => {
    const owner = (await personas("admin", root)).find((p) => p.name === "Owner (demo)")!;
    const res = await t.post("admin", "/api/admin/auth/sign-in", {
      body: { identifier: owner.identifier, password: owner.password },
      cookie: admin,
      ip: freshIp(),
    });
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeDefined();
    // the seeded history has the Owner's earlier sign-ins; this one is at the story start
    const audit = await pg.owner.query(
      "SELECT 1 FROM audit_log WHERE action = 'auth.sign_in' AND actor_login_id = $1 AND demo_at >= $2",
      [owner.id, STORY_START],
    );
    expect(audit.rowCount).toBe(1);
  });

  it("signs a Customer persona in with the real OTP, read back from the Dev Inbox", async () => {
    const ahmad = (await personas("club", root)).find((p) => p.name === "Ahmad Rizal")!;
    // nothing sent to him yet
    expect((await t.get("club", `/api/demo/personas/${ahmad.id}/latest-code`, { cookie: club })).status).toBe(404);
    const ip = freshIp();
    expect(
      (await t.post("club", "/api/club/auth/otp", { body: { phone: ahmad.phone }, cookie: club, ip })).status,
    ).toBe(202);
    const latest = await t.get("club", `/api/demo/personas/${ahmad.id}/latest-code`, { cookie: club });
    expect(latest.status).toBe(200);
    const { code } = (await latest.json()) as { code: string };
    expect(code).toMatch(/^\d{6}$/);
    const res = await t.post("club", "/api/club/auth/verify", { body: { phone: ahmad.phone, code }, cookie: club, ip });
    expect(res.status).toBe(200);
    expect((await meOf(res)).customerId).toBe(ahmad.id);
  });

  it("gives codes only for Customer personas", async () => {
    const someone = (await pg.owner.query<{ id: string }>("SELECT id FROM customer WHERE phone = '+601100003001'"))
      .rows[0]!;
    expect((await t.get("club", `/api/demo/personas/${someone.id}/latest-code`, { cookie: club })).status).toBe(404);
    const staff = (await personas("admin", root))[0]!;
    expect((await t.get("club", `/api/demo/personas/${staff.id}/latest-code`, { cookie: club })).status).toBe(404);
    expect((await t.get("club", "/api/demo/personas/not-a-uuid/latest-code", { cookie: club })).status).toBe(400);
  });
});

describe("the Demo Clock", () => {
  it("moves forward a day, a week or a calendar month, runs the due jobs and audits the move", async () => {
    expect(await clockNow()).toBe(STORY_START);
    const runs = dueRuns;
    const refreshes = web.calls.length;
    web.lookWhileRefreshing(publicClock);
    try {
      const day = await t.post("admin", "/api/demo/clock", { body: { advance: "1d" }, cookie: admin });
      expect(day.status).toBe(200);
      expect(await day.json()).toEqual({ now: "2026-12-13T00:00:00.000Z" });
      expect(await clockNow()).toBe("2026-12-13T00:00:00.000Z");
      expect(dueRuns).toBe(runs + 1);

      await t.post("admin", "/api/demo/clock", { body: { advance: "7d" }, cookie: admin });
      expect(await clockNow()).toBe("2026-12-20T00:00:00.000Z");
      // 20 Dec 08:00 MYT plus a month is 20 Jan 08:00 MYT
      await t.post("club", "/api/demo/clock", { body: { advance: "1M" }, cookie: club });
      expect(await clockNow()).toBe("2027-01-20T00:00:00.000Z");
    } finally {
      web.lookWhileRefreshing(undefined);
    }
    // every tag, once each move is in
    expect(web.calls.slice(refreshes).map((c) => [c.body, c.seen])).toEqual([
      [{ tags: ALL_CACHE_TAGS }, "2026-12-13T00:00:00.000Z"],
      [{ tags: ALL_CACHE_TAGS }, "2026-12-20T00:00:00.000Z"],
      [{ tags: ALL_CACHE_TAGS }, "2027-01-20T00:00:00.000Z"],
    ]);

    const moves = await pg.owner.query<{ before: { now: string }; after: { now: string }; demo_at: Date }>(
      "SELECT before, after, demo_at FROM audit_log WHERE action = 'demo.clock_move' ORDER BY id",
    );
    expect(moves.rows.map((r) => [r.before.now, r.after.now])).toEqual([
      ["2026-12-12T00:00:00.000Z", "2026-12-13T00:00:00.000Z"],
      ["2026-12-13T00:00:00.000Z", "2026-12-20T00:00:00.000Z"],
      ["2026-12-20T00:00:00.000Z", "2027-01-20T00:00:00.000Z"],
    ]);
  });

  it("sets a time that isn't in the past", async () => {
    const res = await t.post("admin", "/api/demo/clock", {
      body: { setTo: "2027-01-20T20:30:00+08:00" },
      cookie: admin,
    });
    expect(res.status).toBe(200);
    expect(await clockNow()).toBe("2027-01-20T12:30:00.000Z");
  });

  it("refuses to go back in time, which only Reset demo may do", async () => {
    const before = await clockNow();
    const runs = dueRuns;
    const res = await t.post("admin", "/api/demo/clock", {
      body: { setTo: "2026-12-12T08:00:00+08:00" },
      cookie: admin,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { type: string }).type).toBe("/problems/clock-in-past");
    expect(await clockNow()).toBe(before);
    expect(dueRuns).toBe(runs);
  });

  it("reads the current time for the Demo Panel on any site", async () => {
    for (const [site, cookie] of [
      ["root", root],
      ["club", club],
      ["admin", admin],
    ] as const) {
      const res = await t.get(site, "/api/demo/clock", { cookie });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ now: await clockNow() });
    }
  });

  it("keeps real time running underneath", async () => {
    const before = await clockNow();
    t.advance(DAY);
    expect(await clockNow()).toBe(new Date(new Date(before).getTime() + DAY).toISOString());
  });

  it("rejects bodies outside the contract", async () => {
    for (const body of [
      {},
      { advance: "2d" },
      { setTo: "tomorrow" },
      { advance: "1d", setTo: "2027-02-01T00:00:00Z" },
    ]) {
      expect((await t.post("admin", "/api/demo/clock", { body, cookie: admin })).status, JSON.stringify(body)).toBe(
        400,
      );
    }
  });

  it("needs the access cookie", async () => {
    expect((await t.post("admin", "/api/demo/clock", { body: { advance: "1d" } })).status).toBe(403);
  });
});

type Page = {
  messages: { id: string; channel: string; toCustomerId: string | null; sentAt: string }[];
  nextCursor: string | null;
};

describe("the Dev Inbox", () => {
  const page = async (query = "") => {
    const res = await t.get("root", `/api/demo/dev-inbox${query}`, { cookie: root });
    expect(res.status).toBe(200);
    return (await res.json()) as Page;
  };

  it("pages through every message, newest first", async () => {
    const total = Number(
      (await pg.owner.query<{ n: string }>("SELECT count(*) AS n FROM dev_inbox_message")).rows[0]!.n,
    );
    const seen: Page["messages"] = [];
    let cursor: string | null = null;
    do {
      const p: Page = await page(cursor ? `?cursor=${cursor}` : "");
      expect(p.messages.length).toBeLessThanOrEqual(50);
      seen.push(...p.messages);
      cursor = p.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(total);
    expect(new Set(seen.map((m) => m.id)).size).toBe(total);
    const times = seen.map((m) => m.sentAt);
    expect(times).toEqual([...times].sort().reverse());
  });

  it("filters by channel and by Customer", async () => {
    const sms = await page("?channel=sms");
    expect(sms.messages.length).toBeGreaterThan(0);
    expect(sms.messages.every((m) => m.channel === "sms")).toBe(true);

    const rajesh = (await pg.owner.query<{ id: string }>("SELECT id FROM customer WHERE phone = '+601100001004'"))
      .rows[0]!;
    const his = await page(`?customerId=${rajesh.id}`);
    expect(his.messages.length).toBeGreaterThan(0);
    expect(his.messages.every((m) => m.toCustomerId === rajesh.id)).toBe(true);
  });

  it("filters by any Customer's phone, including codes sent before they exist", async () => {
    const someone = (
      await pg.owner.query<{ id: string; phone: string }>(
        `SELECT c.id, c.phone FROM customer c
         WHERE c.phone NOT LIKE '+6011000010%'
           AND EXISTS (SELECT 1 FROM dev_inbox_message m WHERE m.to_customer_id = c.id)
         ORDER BY c.phone LIMIT 1`,
      )
    ).rows[0]!;
    const theirs = await page(`?phone=${encodeURIComponent(someone.phone)}`);
    expect(theirs.messages.length).toBeGreaterThan(0);
    expect(theirs.messages.every((m) => m.toCustomerId === someone.id)).toBe(true);

    const stranger = "+601100009901";
    const sent = await t.post("club", "/api/club/auth/otp", { body: { phone: stranger }, cookie: club, ip: freshIp() });
    expect(sent.status).toBe(202);
    const codes = await page(`?phone=${encodeURIComponent(stranger)}&channel=sms`);
    expect(codes.messages).toHaveLength(1);
    expect(codes.messages[0]).toMatchObject({ toCustomerId: null });

    expect((await t.get("root", "/api/demo/dev-inbox?phone=12345", { cookie: root })).status).toBe(400);
  });

  it("rejects a made-up cursor and unknown filters", async () => {
    expect((await t.get("root", "/api/demo/dev-inbox?cursor=bm9wZQ", { cookie: root })).status).toBe(400);
    expect((await t.get("root", "/api/demo/dev-inbox?channel=pigeon", { cookie: root })).status).toBe(400);
    expect((await t.get("root", "/api/demo/dev-inbox?customerId=1", { cookie: root })).status).toBe(400);
    expect((await t.get("root", "/api/demo/dev-inbox?page=2", { cookie: root })).status).toBe(400);
  });

  it("is only past the gate", async () => {
    expect((await t.get("root", "/api/demo/dev-inbox")).status).toBe(403);
    // a cookie from another site doesn't count here
    expect((await t.get("root", "/api/demo/dev-inbox", { cookie: club })).status).toBe(403);
  });
});

describe("the Reset demo route", () => {
  it("needs the confirmation word", async () => {
    expect((await t.post("root", "/api/demo/reset", { body: {}, cookie: root })).status).toBe(400);
    expect((await t.post("root", "/api/demo/reset", { body: { confirm: "reset" }, cookie: root })).status).toBe(400);
  });

  it("puts the clock back to the story start, drops photos the seed doesn't use, and allows one reset per 30 seconds", async () => {
    t.advance(60_000);
    const refreshes = web.calls.length;
    const stray = `clean/${randomUUID()}.webp`;
    bucket.objects.set(stray, new Date(t.now().getTime() - DAY));
    web.lookWhileRefreshing(publicClock);
    const res = await t
      .post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: both(root) })
      .finally(() => web.lookWhileRefreshing(undefined));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { now: string; checks: { name: string; status: string }[] };
    expect(body.now).toBe(STORY_START);
    expect(body.checks).toContainEqual({ name: "Ahmad's start", status: "passed" });
    expect(body.checks).toContainEqual({ name: "Rajesh", status: "passed" });
    expect(await clockNow()).toBe(STORY_START);
    expect(web.calls.slice(refreshes).map((c) => [c.body, c.seen])).toEqual([[{ tags: ALL_CACHE_TAGS }, STORY_START]]);
    expect(bucket.objects.has(stray)).toBe(false);

    const again = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root });
    expect(again.status).toBe(429);
    expect(Number(again.headers.get("retry-after"))).toBeGreaterThan(0);
  }, 120_000);

  it("answers 500 naming the failed seed check", async () => {
    t.advance(60_000);
    const real = resetService;
    resetService = async () => ({ ok: false, failedCheck: "Ahmad's start" });
    try {
      const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root });
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({ type: "/problems/seed-check-failed", check: "Ahmad's start" });
    } finally {
      resetService = real;
    }
  });

  it("needs the access cookie", async () => {
    t.advance(60_000);
    expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" } })).status).toBe(403);
  });
});

describe("a web that can't be refreshed", () => {
  it("fails neither a reset nor a clock move, and the key stays out of the log", async () => {
    t.advance(60_000);
    const real = resetService;
    resetService = async () => ({ ok: true, now: new Date(STORY_START), checks: [] });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    web.answerWith(503);
    try {
      expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root })).status).toBe(200);
      expect((await t.post("admin", "/api/demo/clock", { body: { advance: "1d" }, cookie: admin })).status).toBe(200);
      expect(logged.mock.calls).toEqual([["cache refresh failed: HTTP 503"], ["cache refresh failed: HTTP 503"]]);
      expect(JSON.stringify(logged.mock.calls)).not.toContain(config.cacheRefreshKey);
    } finally {
      web.answerWith(200);
      logged.mockRestore();
      resetService = real;
    }
  });
});
