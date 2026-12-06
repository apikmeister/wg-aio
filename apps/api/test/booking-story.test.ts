import { beforeAll, describe, expect, it } from "vitest";
import { holdRelease } from "../src/bookings/holds.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { createDueRunner } from "../src/due/runner.js";
import { freshIp, latestCode, MINUTE, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config, SCHEDULER_KEY } from "./support.js";

const pg = useDb();

let resetService: DemoReset;
const bucket = memoryStorage();
const t = demoApp(pg, {}, (d) => ({
  demoReset: (ctx) => resetService(ctx),
  storage: bucket.storage,
  runDue: createDueRunner(pg.appPool, [holdRelease(d)]),
}));

const AHMAD = "+601100001001";
const RAJESH = "+601100001004";
const LIM = "+601100001005";

let root: string;
let club: string;
let cheras: string;
let civic: string;

const idOf = async (sql: string, params: unknown[]) => (await pg.owner.query<{ id: string }>(sql, params)).rows[0]!.id;

// a Customer persona signs in once with the real OTP, read back from the Dev Inbox
const sessions = new Map<string, Promise<string>>();
const signIn = (phone: string) => {
  if (!sessions.has(phone)) sessions.set(phone, otpSignIn(phone));
  return sessions.get(phone)!;
};

async function otpSignIn(phone: string) {
  const ip = freshIp();
  await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: club, ip });
  const code = await latestCode(pg.db, phone);
  const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code }, cookie: club, ip });
  expect(res.status).toBe(200);
  return both(club, sessionCookie(res));
}

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    realNow: () => t.now(),
  });
  root = await enter(t, "root");
  club = await enter(t, "club");
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root });
  expect(res.status).toBe(200);
  cheras = await idOf("SELECT id FROM branch WHERE code = 'chr'", []);
  civic = await idOf("SELECT id FROM vehicle WHERE plate = $1", ["WXY 8812"]);
}, 120_000);

describe("GET /api/public/clock", () => {
  it("reads the Demo Clock, Sat 12 Dec 2026 08:30 MYT after a reset, and is never cached", async () => {
    const res = await t.get("root", "/api/public/clock", { cookie: root });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ now: "2026-12-12T00:30:00.000Z" });
    expect(res.headers.get("cache-control")).toContain("no-store");
    // Demo Mode keeps even public data behind the Access Code
    expect((await t.get("root", "/api/public/clock")).status).toBe(403);
    expect((await t.get("root", "/api/public/catalogue")).status).toBe(403);
  });
});

type CatalogueService = {
  code: string;
  name: { en: string };
  bayType: string;
  pricing: string;
  rates: { sizeClass: string; priceSen: number; durationMin: number }[];
};

// RM and hours per Size Class S, M, L, XL, straight from the price list and the default durations
const PRICE_LIST: Record<string, [string, string, number[], number[]]> = {
  premium_car_wash: ["Premium Car Wash", "wash", [23, 30, 35, 40], [0.5, 0.5, 1, 1]],
  hydro_sealant: ["Hydro Sealant", "wash", [35, 40, 45, 50], [0.5, 0.5, 0.5, 0.5]],
  basic_polish: ["Basic Polish", "general", [230, 260, 310, 390], [3, 3.5, 4, 5]],
  fine_polish: ["Fine Polish", "general", [420, 520, 620, 780], [6, 7, 8, 10]],
  ceramic_coating: ["Ceramic Coating", "general", [430, 530, 630, 730], [3, 3.5, 4, 5]],
  headlight_restoration: ["Headlight Restoration & Coating", "general", [220, 240, 270, 320], [1.5, 1.5, 2, 2]],
  glass_watermark: ["Glass Watermark Removal + Coating", "general", [310, 380, 480, 580], [2, 2.5, 3, 3.5]],
  leather_cleaning: ["Leather Cleaning & Treatment", "general", [480, 580, 630, 660], [3, 3.5, 4, 4.5]],
  fabric_cleaning: ["Fabric Cleaning & Treatment", "general", [550, 650, 750, 850], [4, 4.5, 5, 6]],
  dashboard_trim_carpet: [
    "Dashboard / Door Trim / Carpet Clean & Protect",
    "general",
    [380, 440, 490, 550],
    [2, 2.5, 3, 3],
  ],
  sanitising: ["Sanitising Treatment", "general", [50, 60, 70, 80], [0.5, 0.5, 0.5, 0.5]],
};

describe("GET /api/public/catalogue", () => {
  it("lists every Service with its price and duration for each Size Class", async () => {
    const res = await t.get("root", "/api/public/catalogue", { cookie: root });
    expect(res.status).toBe(200);
    const { services } = (await res.json()) as { services: CatalogueService[] };

    const priced = services.filter((s) => s.pricing === "size_class");
    expect(Object.fromEntries(priced.map((s) => [s.code, [s.name.en, s.bayType, s.rates]]))).toEqual(
      Object.fromEntries(
        Object.entries(PRICE_LIST).map(([code, [name, bay, rm, hours]]) => [
          code,
          [
            name,
            bay,
            ["S", "M", "L", "XL"].map((sizeClass, i) => ({
              sizeClass,
              priceSen: rm[i]! * 100,
              durationMin: hours[i]! * 60,
            })),
          ],
        ]),
      ),
    );
  });

  it("lists PPF and window film as priced by Quotation, in a Film Bay", async () => {
    const res = await t.get("club", "/api/public/catalogue", { cookie: club });
    const { services } = (await res.json()) as { services: CatalogueService[] };
    const quoted = services.filter((s) => s.pricing === "quotation");
    expect(quoted.map((s) => [s.name.en, s.bayType, s.rates])).toEqual([
      ["Partial PPF", "film", []],
      ["Full Car PPF", "film", []],
      ["Headlights & Side Mirrors PPF", "film", []],
      ["Window Film", "film", []],
    ]);
  });
});

type Options = {
  sizeClass: string;
  services: { id: string; code: string; priceSen: number; durationMin: number }[];
  addOnRules: { requires: { serviceId: string; anyOf: string[] }[]; atMostOne: string[][] };
  tierDiscountPct: number;
};

describe("GET /api/club/booking/options", () => {
  it("gives Ahmad the Cheras Services priced for his Civic (M), the Add-on rules and his Gold discount", async () => {
    const ahmad = await signIn(AHMAD);
    const res = await t.get("club", `/api/club/booking/options?branchId=${cheras}&vehicleId=${civic}`, {
      cookie: ahmad,
    });
    expect(res.status).toBe(200);
    const options = (await res.json()) as Options;
    expect(options.sizeClass).toBe("M");
    expect(options.tierDiscountPct).toBe(5);
    expect(Object.fromEntries(options.services.map((s) => [s.code, [s.priceSen, s.durationMin]]))).toEqual(
      Object.fromEntries(
        Object.entries(PRICE_LIST).map(([code, [, , rm, hours]]) => [code, [rm[1]! * 100, hours[1]! * 60]]),
      ),
    );

    const code = (id: string) => options.services.find((s) => s.id === id)!.code;
    expect(options.addOnRules.requires.map((r) => [code(r.serviceId), r.anyOf.map(code).sort()])).toEqual([
      ["hydro_sealant", ["premium_car_wash"]],
      ["ceramic_coating", ["basic_polish", "fine_polish"]],
    ]);
    expect(options.addOnRules.atMostOne.map((group) => group.map(code).sort())).toEqual([
      ["basic_polish", "fine_polish"],
    ]);
  });
});

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();

async function serviceIds(cookie: string, branchId: string, vehicleId: string, codes: string[]) {
  const res = await t.get("club", `/api/club/booking/options?branchId=${branchId}&vehicleId=${vehicleId}`, { cookie });
  const { services } = (await res.json()) as Options;
  return codes.map((code) => services.find((s) => s.code === code)!.id);
}

const availability = (cookie: string, q: { branchId: string; vehicleId: string; serviceIds: string[]; date: string }) =>
  t.get(
    "club",
    `/api/club/booking/availability?branchId=${q.branchId}&vehicleId=${q.vehicleId}&date=${q.date}&${q.serviceIds
      .map((id) => `serviceIds=${id}`)
      .join("&")}`,
    { cookie },
  );

type Availability = {
  durationMin: number;
  bayType: string;
  starts: { start: string; readyAt: string }[];
  totalSen: number;
  tierDiscountPct: number;
  estimatedTotalSen: number;
  holdMinutes: number;
};

describe("GET /api/club/booking/availability", () => {
  it("offers Ahmad G2 at 10:00, ready 20:30, for Fine Polish + Ceramic Coating on the story day", async () => {
    const ahmad = await signIn(AHMAD);
    const ids = await serviceIds(ahmad, cheras, civic, ["fine_polish", "ceramic_coating"]);
    const res = await availability(ahmad, { branchId: cheras, vehicleId: civic, serviceIds: ids, date: "2026-12-12" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Availability;
    // 7 h + 3.5 h, and only G2 is free for it; Cheras closes at 21:00
    expect(body.durationMin).toBe(630);
    expect(body.bayType).toBe("general");
    expect(body.starts).toEqual([
      { start: myt("2026-12-12 10:00"), readyAt: myt("2026-12-12 20:30") },
      { start: myt("2026-12-12 10:30"), readyAt: myt("2026-12-12 21:00") },
    ]);
    // RM1,050 less 5% Gold = RM997.50
    expect(body).toMatchObject({ totalSen: 105000, tierDiscountPct: 5, estimatedTotalSen: 99750, holdMinutes: 15 });
  });
});

type Booking = {
  id: string;
  code: string;
  status: string;
  bay: { code: string; type: string };
  start: string;
  readyAt: string;
  holdExpiresAt: string | null;
  lines: { serviceId: string; priceSen: number; durationMin: number }[];
  totalSen: number;
  estimatedTotalSen: number;
};

const book = (cookie: string, body: Record<string, unknown>) => t.post("club", "/api/club/bookings", { body, cookie });

describe("POST /api/club/bookings", () => {
  it("holds G2 10:00–20:30 for Ahmad as a Tentative Booking for 15 minutes, priced by the server", async () => {
    const ahmad = await signIn(AHMAD);
    const [fine, ceramic] = await serviceIds(ahmad, cheras, civic, ["fine_polish", "ceramic_coating"]);
    const res = await book(ahmad, {
      branchId: cheras,
      vehicleId: civic,
      serviceIds: [ceramic, fine],
      start: myt("2026-12-12 10:00"),
    });
    expect(res.status).toBe(201);
    const booking = (await res.json()) as Booking;
    expect(booking).toMatchObject({
      status: "tentative",
      bay: { code: "G2", type: "general" },
      start: myt("2026-12-12 10:00"),
      readyAt: myt("2026-12-12 20:30"),
      holdExpiresAt: myt("2026-12-12 08:45"),
      totalSen: 105000,
      estimatedTotalSen: 99750,
    });
    // the polish runs first, then the coating
    expect(booking.lines).toEqual([
      { serviceId: fine, priceSen: 52000, durationMin: 420 },
      { serviceId: ceramic, priceSen: 53000, durationMin: 210 },
    ]);

    const audit = await pg.owner.query(
      "SELECT actor_login_id, branch_id, after FROM audit_log WHERE action = 'booking.create' AND target_id = $1",
      [booking.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ branch_id: cheras, after: { status: "tentative", bay: "G2" } });

    // G2 was the only General-capable Bay free, so the day has nothing left for this work
    const after = await availability(ahmad, {
      branchId: cheras,
      vehicleId: civic,
      serviceIds: [fine!, ceramic!],
      date: "2026-12-12",
    });
    expect(((await after.json()) as Availability).starts).toEqual([]);
  });
});

describe("two Customers racing for the last free Bay", () => {
  it("gives it to exactly one; the other hears it was just taken, with the next three free starts", async () => {
    const [lim, rajesh] = await Promise.all([signIn(LIM), signIn(RAJESH)]);
    const model3 = await idOf("SELECT id FROM vehicle WHERE plate = $1", ["VMT 3333"]);
    const myvi = await idOf("SELECT id FROM vehicle WHERE plate = $1", ["BNM 4417"]);
    const [wash] = await serviceIds(lim, cheras, model3, ["premium_car_wash"]);
    // at 12:00 W1 has the X50 and G1, G2 and F1 are busy: only W2 is left
    const noon = myt("2026-12-12 12:00");

    const results = await Promise.all([
      book(lim, { branchId: cheras, vehicleId: model3, serviceIds: [wash], start: noon }),
      book(rajesh, { branchId: cheras, vehicleId: myvi, serviceIds: [wash], start: noon }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const winner = results.find((r) => r.status === 201)!;
    const loser = results.find((r) => r.status === 409)!;
    expect(((await winner.json()) as Booking).bay.code).toBe("W2");
    expect(await loser.json()).toMatchObject({
      type: "/problems/just-taken",
      // W1 is free again once the X50 is done at 12:30
      nextStarts: [myt("2026-12-12 12:30"), myt("2026-12-12 13:00"), myt("2026-12-12 13:30")],
    });

    const held = await pg.owner.query("SELECT 1 FROM booking WHERE lower(time_range) = $1 AND source = 'online'", [
      noon,
    ]);
    expect(held.rowCount).toBe(1);
  });
});

// last, because it moves the clock on
describe("the 15-minute hold", () => {
  const runDue = () =>
    t.post("root", "/api/internal/run-due", { headers: { authorization: `Bearer ${SCHEDULER_KEY}` } });

  it("is released by run-due once 15 minutes pass on the Demo Clock, and the times are offered again", async () => {
    const [ahmad, lim] = await Promise.all([signIn(AHMAD), signIn(LIM)]);
    const model3 = await idOf("SELECT id FROM vehicle WHERE plate = $1", ["VMT 3333"]);
    const [wash] = await serviceIds(lim, cheras, model3, ["premium_car_wash"]);
    const [fine, ceramic] = await serviceIds(ahmad, cheras, civic, ["fine_polish", "ceramic_coating"]);
    const washAt = async () =>
      (
        (await (
          await availability(lim, { branchId: cheras, vehicleId: model3, serviceIds: [wash!], date: "2026-12-12" })
        ).json()) as Availability
      ).starts.map((s) => s.start);
    const holds = async () =>
      (
        await pg.owner.query<{ status: string; claims: number }>(
          `SELECT b.status, (SELECT count(*)::int FROM bay_claim c WHERE c.booking_id = b.id) AS claims
           FROM booking b WHERE b.hold_expires_at = $1 ORDER BY lower(b.time_range)`,
          [myt("2026-12-12 08:45")],
        )
      ).rows;

    expect(await washAt()).not.toContain(myt("2026-12-12 12:00"));

    // 14 minutes in, nothing is due yet
    t.advance(14 * MINUTE);
    expect((await runDue()).status).toBe(200);
    expect(await holds()).toEqual([
      { status: "tentative", claims: 1 },
      { status: "tentative", claims: 1 },
    ]);

    t.advance(MINUTE);
    expect((await runDue()).status).toBe(200);
    expect(await holds()).toEqual([
      { status: "released", claims: 0 },
      { status: "released", claims: 0 },
    ]);
    const audit = await pg.owner.query(
      "SELECT actor_login_id FROM audit_log WHERE action = 'booking.release' AND demo_at = $1",
      [myt("2026-12-12 08:45")],
    );
    expect(audit.rows).toEqual([{ actor_login_id: null }, { actor_login_id: null }]);

    expect(await washAt()).toContain(myt("2026-12-12 12:00"));
    // at 08:45 the 90 minutes' notice the demo runs with rules out 10:00, but G2 is free again from 10:30
    const res = await availability(ahmad, {
      branchId: cheras,
      vehicleId: civic,
      serviceIds: [fine!, ceramic!],
      date: "2026-12-12",
    });
    expect(((await res.json()) as Availability).starts).toEqual([
      { start: myt("2026-12-12 10:30"), readyAt: myt("2026-12-12 21:00") },
    ]);
  });
});
