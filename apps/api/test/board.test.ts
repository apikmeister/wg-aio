import { beforeAll, describe, expect, it } from "vitest";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { freshIp, latestCode, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();
let resetService: DemoReset;
const t = demoApp(pg, {}, () => ({ demoReset: (ctx) => resetService(ctx), storage: memoryStorage().storage }));

const STORY_DAY = "2026-12-12";
const UNKNOWN_ID = "0190f0a0-0000-7000-8000-000000000000";

type Item = {
  kind: "booking" | "job";
  id: string;
  start: string;
  end: string;
  status: string;
  vehicle: { make: string | null; model: string | null; plate: string | null };
  customer: { id: string | null; name: string; phone: string | null };
  booking?: { id: string; end: string } | null;
  bayType?: string;
  canCheckIn?: boolean;
  services: { en: string }[];
  totalSen: number | null;
};
type Board = {
  view: "full" | "limited";
  pickDay: boolean;
  date: string;
  now: string;
  hours: { opensAt: string; closesAt: string } | null;
  bays: { id: string; code: string; type: string; active: boolean; items: Item[] }[];
};

let access: { root: string; club: string; admin: string };
let cheras: string;
let kotaDamansara: string;

async function staff(key: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: `${key}@example.test`, password: DEMO.personaPassword },
    cookie: access.admin,
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  return both(access.admin, sessionCookie(res));
}

const board = (cookie: string | undefined, query: string, site: "admin" | "club" | "root" = "admin") =>
  t.get(site, `/api/admin/board?${query}`, { cookie });
const at = (branchId: string, date = STORY_DAY) => `branchId=${branchId}&date=${date}`;
const read = async (cookie: string, query: string) => {
  const res = await board(cookie, query);
  expect(res.status).toBe(200);
  return (await res.json()) as Board;
};

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  access = { root: await enter(t, "root"), club: await enter(t, "club"), admin: await enter(t, "admin") };
  expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: access.root })).status).toBe(
    200,
  );
  const res = await t.get("root", "/api/demo/personas?site=admin", { cookie: access.root });
  const { personas } = (await res.json()) as { personas: { name: string; branch: { id: string } | null }[] };
  cheras = personas.find((p) => p.name === "Siew Ling")!.branch!.id;
  kotaDamansara = personas.find((p) => p.name === "Farid")!.branch!.id;
}, 180_000);

// make and the model's first word, as the story names the cars
const car = (i: Item) => `${i.vehicle.make} ${i.vehicle.model?.split(" ")[0]}`;

describe("GET /api/admin/board", () => {
  it("shows the Owner Saturday's Cheras board as it stands at 08:00, with G2 free", async () => {
    const res = await board(await staff("owner"), at(cheras));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Board;
    expect(body.date).toBe("2026-12-12");
    expect(body.now).toBe("2026-12-12T08:00:00+08:00");
    expect(body.hours).toEqual({ opensAt: "10:00", closesAt: "21:00" });

    const plan = body.bays.map((b) => ({
      bay: b.code,
      type: b.type,
      items: b.items.map((i) => [car(i), i.kind, i.start.slice(11, 16), i.end.slice(11, 16), i.status]),
    }));
    expect(plan).toEqual([
      {
        bay: "W1",
        type: "wash",
        items: [
          ["Perodua Myvi", "booking", "10:00", "10:30", "confirmed"],
          ["Honda City", "booking", "10:30", "11:30", "confirmed"],
          ["Proton X50", "booking", "12:00", "12:30", "confirmed"],
        ],
      },
      { bay: "W2", type: "wash", items: [["Toyota Alphard", "booking", "10:00", "11:00", "confirmed"]] },
      {
        bay: "G1",
        type: "general",
        items: [
          ["Perodua Axia", "booking", "10:00", "13:00", "confirmed"],
          ["Mazda CX-5", "booking", "13:00", "16:30", "confirmed"],
        ],
      },
      { bay: "G2", type: "general", items: [] },
      { bay: "F1", type: "film", items: [["Toyota Vios", "booking", "10:00", "13:30", "confirmed"]] },
    ]);

    const items = body.bays.flatMap((b) => b.items);
    for (const i of items) {
      expect(i.start.slice(0, 10)).toBe("2026-12-12");
      expect(i.start).toMatch(/\+08:00$/);
      expect(i.vehicle.plate).toMatch(/^[A-Z]+ \d+$/);
      expect(i.customer.name).toMatch(/^\S+ \S+/);
      expect(i.customer.phone).toMatch(/^011-•••• \d{4}$/);
      expect(i.customer.id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(JSON.stringify(body)).not.toMatch(/\+60110000/);

    // what each car is in for, priced from its Booking's lines
    const w1 = body.bays.find((b) => b.code === "W1")!.items;
    expect(
      w1.filter((i) => car(i) !== "Honda City").map((i) => [car(i), i.services.map((s) => s.en), i.totalSen]),
    ).toEqual([
      ["Perodua Myvi", ["Premium Car Wash"], 2300],
      ["Proton X50", ["Premium Car Wash"], 3000],
    ]);
    for (const i of items) {
      expect(i.services.length).toBeGreaterThan(0);
      expect(i.totalSen).toBeGreaterThan(0);
    }
  });

  it("shows a past day's work once, as Jobs, with Farah's coating as a collected Job", async () => {
    const res = await board(await staff("owner"), at(cheras, "2026-11-28"));
    expect(res.status).toBe(200);
    const items = ((await res.json()) as Board).bays.flatMap((b) => b.items);
    expect(items.filter((i) => i.customer.name === "Farah Aziz").map((i) => [i.kind, i.status])).toEqual([
      ["job", "collected"],
    ]);
    // a Job shows its Agreed Work rather than what was booked
    const farah = items.find((i) => i.customer.name === "Farah Aziz")!;
    expect(farah.services.length).toBeGreaterThan(0);
    expect(farah.totalSen).toBeGreaterThan(0);
    expect(items.filter((i) => i.kind === "booking" && i.status !== "no_show")).toEqual([]);
  });

  it("tells each Job where its Booking was booked to end, even once it overruns", async () => {
    const owner = await staff("owner");
    const farahsJob = async () =>
      (await read(owner, at(cheras, "2026-11-28"))).bays
        .flatMap((b) => b.items)
        .find((i) => i.kind === "job" && i.customer.name === "Farah Aziz")!;
    const job = await farahsJob();
    const { rows } = await pg.owner.query<{ id: string; ends: string }>(
      `SELECT b.id, to_char(upper(b.time_range) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"') AS ends
       FROM job j JOIN booking b ON b.id = j.booking_id WHERE j.id = $1`,
      [job.id],
    );
    expect(job.booking).toEqual({ id: rows[0]!.id, end: rows[0]!.ends });

    const stretch = (by: string) =>
      pg.owner.query(
        `UPDATE job SET occupied_range = tstzrange(lower(occupied_range), upper(occupied_range) + $2::interval) WHERE id = $1`,
        [job.id, by],
      );
    await stretch("1 hour");
    try {
      const overrun = await farahsJob();
      expect(overrun.booking).toEqual(job.booking);
      expect(Date.parse(overrun.end) - Date.parse(job.end)).toBe(3_600_000);
    } finally {
      await stretch("-1 hour");
    }
  });

  it("gives a Walk-in's Job no Booking", async () => {
    const items = (await read(await staff("owner"), at(cheras, "2026-10-24"))).bays.flatMap((b) => b.items);
    const walkIn = items.find((i) => i.kind === "job" && i.customer.name === "Ahmad Rizal");
    expect(walkIn?.booking).toBeNull();
  });

  it("hides a Tentative Booking once its hold runs out on the Demo Clock, before the release job runs", async () => {
    const owner = await staff("owner");
    const alphard = (await read(owner, at(cheras))).bays.find((b) => b.code === "W2")!.items[0]!;
    const onBoard = async () =>
      (await read(owner, at(cheras))).bays.flatMap((b) => b.items).find((i) => i.id === alphard.id);
    const hold = (until: string) =>
      pg.owner.query("UPDATE booking SET status = 'tentative', hold_expires_at = $2 WHERE id = $1", [
        alphard.id,
        until,
      ]);
    try {
      await hold("2026-12-12 08:01+08");
      expect((await onBoard())?.status).toBe("tentative");
      await hold("2026-12-12 08:00+08");
      expect(await onBoard()).toBeUndefined();
      await hold("2026-12-12 07:45+08");
      expect(await onBoard()).toBeUndefined();
    } finally {
      await pg.owner.query("UPDATE booking SET status = 'confirmed', hold_expires_at = NULL WHERE id = $1", [
        alphard.id,
      ]);
    }
  });

  it("keeps an inactive Bay on the board, flagged, only on a day it has work", async () => {
    const owner = await staff("owner");
    const setActive = (active: boolean) =>
      pg.owner.query("UPDATE bay SET active = $2 WHERE branch_id = $1 AND code IN ('G1', 'G2')", [cheras, active]);
    await setActive(false);
    try {
      const bays = (await read(owner, at(cheras))).bays;
      expect(bays.map((b) => [b.code, b.active])).toEqual([
        ["W1", true],
        ["W2", true],
        ["G1", false],
        ["F1", true],
      ]);
      expect(bays.find((b) => b.code === "G1")!.items.map(car)).toEqual(["Perodua Axia", "Mazda CX-5"]);
    } finally {
      await setActive(true);
    }
  });

  it("still shows the board to an Owner or Branch Manager whose own Customer is booked on it", async () => {
    const { rows: booked } = await pg.owner.query<{ id: string; plate: string }>(
      `SELECT DISTINCT ON (b.customer_id) b.customer_id AS id, v.plate FROM booking b
       JOIN vehicle v ON v.id = b.vehicle_id
       WHERE b.branch_id = $1 AND b.time_range && tstzrange('2026-12-12 00:00+08', '2026-12-13 00:00+08')
         AND NOT EXISTS (SELECT 1 FROM login l WHERE l.customer_id = b.customer_id)
       LIMIT 2`,
      [cheras],
    );
    expect(booked).toHaveLength(2);
    for (const [i, key] of ["owner", "siewling"].entries()) {
      const email = `${key}@example.test`;
      const { rows } = await pg.owner.query<{ phone: string }>("SELECT phone FROM login WHERE email = $1", [email]);
      await pg.owner.query(
        "UPDATE login SET phone = c.phone, customer_id = c.id FROM customer c WHERE c.id = $2 AND login.email = $1",
        [email, booked[i]!.id],
      );
      try {
        const items = (await read(await staff(key), at(cheras))).bays.flatMap((b) => b.items);
        expect(items.map((it) => it.vehicle.plate)).toContain(booked[i]!.plate);
      } finally {
        await pg.owner.query("UPDATE login SET customer_id = NULL, phone = $2 WHERE email = $1", [
          email,
          rows[0]!.phone,
        ]);
      }
    }
  });

  it("lets the Owner read any Branch on any day", async () => {
    const owner = await staff("owner");
    const res = await board(owner, at(kotaDamansara));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Board).bays.map((b) => b.code)).toContain("F1");
    expect((await board(owner, at(cheras, "2026-12-19"))).status).toBe(200);
  });

  it("keeps the Branch Manager and Front Desk to their own Branch, on any day", async () => {
    for (const key of ["siewling", "nadia"]) {
      const cookie = await staff(key);
      expect((await board(cookie, at(cheras))).status).toBe(200);
      expect((await board(cookie, at(cheras, "2026-12-19"))).status).toBe(200);
      expect((await board(cookie, at(kotaDamansara))).status).toBe(403);
    }
  });

  it("shows a Detailer today's board at their own Branch, with first names and no phones", async () => {
    const cookie = await staff("weijie");
    const res = await board(cookie, at(cheras));
    expect(res.status).toBe(200);
    const items = ((await res.json()) as Board).bays.flatMap((b) => b.items);
    expect(items.map(car)).toContain("Perodua Axia");
    for (const i of items) {
      expect(i.customer.phone).toBeNull();
      expect(i.customer.id).toBeNull();
      expect(i.customer.name).toMatch(/^\S+$/);
      expect(i.services.length).toBeGreaterThan(0);
      expect(i.totalSen).toBeNull();
    }
    expect(JSON.stringify(items)).not.toMatch(/\+60|•/);
  });

  it("refuses a Detailer any other day, or another Branch", async () => {
    const cookie = await staff("weijie");
    expect((await board(cookie, at(cheras, "2026-12-13"))).status).toBe(403);
    expect((await board(cookie, at(cheras, "2026-12-11"))).status).toBe(403);
    expect((await board(cookie, at(kotaDamansara))).status).toBe(403);
  });

  it("follows the Demo Clock for a Detailer's today", async () => {
    const cookie = await staff("hafiz");
    const res = await t.post("root", "/api/demo/clock", { body: { advance: "1d" }, cookie: access.root });
    expect(res.status).toBe(200);
    try {
      expect((await board(cookie, at(cheras, "2026-12-13"))).status).toBe(200);
      expect((await board(cookie, at(cheras))).status).toBe(403);
    } finally {
      await pg.owner.query("UPDATE demo_state SET clock_offset_ms = clock_offset_ms - 86400000 WHERE id = 1");
    }
  });

  it("tells each role how much of the board it sees and whether it can pick another day", async () => {
    for (const [key, view, pickDay] of [
      ["owner", "full", true],
      ["siewling", "full", true],
      ["nadia", "full", true],
      ["weijie", "limited", false],
    ] as const) {
      const body = await read(await staff(key), at(cheras));
      expect([key, body.view, body.pickDay]).toEqual([key, view, pickDay]);
    }
    const past = await read(await staff("nadia"), at(cheras, "2026-12-05"));
    expect([past.view, past.pickDay]).toEqual(["full", true]);
  });

  it("says the lightest Bay type each Booking's work fits", async () => {
    const { bays } = await read(await staff("nadia"), at(cheras));
    const needs = new Map(
      bays.flatMap((b) => b.items.filter((i) => i.kind === "booking").map((i) => [car(i), [b.type, i.bayType]])),
    );
    const rank = ["wash", "general", "film"];
    expect(needs.get("Mazda CX-5")).toEqual(["general", "general"]);
    for (const [bay, need] of needs.values()) expect(rank.indexOf(bay!)).toBeGreaterThanOrEqual(rank.indexOf(need!));
  });

  it("says which Bookings the viewer can check in now: confirmed, due today, and theirs to check in", async () => {
    const bookingsOn = async (cookie: string, date = STORY_DAY) =>
      (await read(cookie, at(cheras, date))).bays.flatMap((b) => b.items).filter((i) => i.kind === "booking");
    const desk = await staff("nadia");
    const today = await bookingsOn(desk);
    expect(today.length).toBeGreaterThan(0);
    expect(today.every((i) => i.status === "confirmed" && i.canCheckIn === true)).toBe(true);
    expect((await bookingsOn(await staff("owner"))).every((i) => i.canCheckIn)).toBe(true);

    // a Detailer sees them but doesn't check cars in
    expect((await bookingsOn(await staff("weijie"))).map((i) => i.canCheckIn)).toEqual(today.map(() => false));

    // not confirmed
    const alphard = today.find((i) => car(i) === "Toyota Alphard")!;
    await pg.owner.query(
      "UPDATE booking SET status = 'tentative', hold_expires_at = '2026-12-12 09:00+08' WHERE id = $1",
      [alphard.id],
    );
    try {
      expect((await bookingsOn(desk)).find((i) => i.id === alphard.id)).toMatchObject({
        status: "tentative",
        canCheckIn: false,
      });
    } finally {
      await pg.owner.query("UPDATE booking SET status = 'confirmed', hold_expires_at = NULL WHERE id = $1", [
        alphard.id,
      ]);
    }

    // not today: the same Bookings once the Demo Clock is a day on, before any no-show is marked
    await pg.owner.query("UPDATE demo_state SET clock_offset_ms = clock_offset_ms + 86400000 WHERE id = 1");
    try {
      const yesterday = await bookingsOn(desk);
      expect(yesterday.map((i) => i.id)).toEqual(today.map((i) => i.id));
      expect(yesterday.some((i) => i.canCheckIn)).toBe(false);
    } finally {
      await pg.owner.query("UPDATE demo_state SET clock_offset_ms = clock_offset_ms - 86400000 WHERE id = 1");
    }
  });

  it("is refused to Sales", async () => {
    const cookie = await staff("marcus");
    expect((await board(cookie, at(cheras))).status).toBe(403);
  });

  it("is refused with no session, a club session, and on the club or root site", async () => {
    expect((await board(access.admin, at(cheras))).status).toBe(401);

    const phone = "+601100001001";
    const ip = freshIp();
    await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: access.club, ip });
    const verified = await t.post("club", "/api/club/auth/verify", {
      body: { phone, code: await latestCode(pg.db, phone) },
      cookie: access.club,
      ip,
    });
    expect(verified.status).toBe(200);
    expect((await board(both(access.admin, sessionCookie(verified)), at(cheras))).status).toBe(401);

    const owner = await staff("owner");
    expect((await board(both(access.club, owner), at(cheras), "club")).status).toBe(403);
    expect((await board(both(access.root, owner), at(cheras), "root")).status).toBe(403);
  });

  it("answers 404 for a Branch that isn't there", async () => {
    expect((await board(await staff("owner"), at(UNKNOWN_ID))).status).toBe(404);
  });

  it("rejects invalid input", async () => {
    const owner = await staff("owner");
    for (const query of [
      `branchId=chr&date=${STORY_DAY}`,
      `branchId=${cheras}&date=12-12-2026`,
      `branchId=${cheras}&date=2026-02-30`,
      `branchId=${cheras}`,
      `date=${STORY_DAY}`,
      `${at(cheras)}&bayId=${UNKNOWN_ID}`,
    ]) {
      const res = await board(owner, query);
      expect(res.status, query).toBe(400);
      expect(res.headers.get("content-type")).toContain("application/problem+json");
    }
  });
});
