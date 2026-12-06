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
  customer: { name: string; phone: string | null };
};
type Board = {
  date: string;
  now: string;
  hours: { opensAt: string; closesAt: string } | null;
  bays: { id: string; code: string; type: string; items: Item[] }[];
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

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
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
  it("shows the Owner Saturday's Cheras board as it stands at 08:30, with G2 free", async () => {
    const res = await board(await staff("owner"), at(cheras));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Board;
    expect(body.date).toBe("2026-12-12");
    expect(body.now).toBe("2026-12-12T08:30:00+08:00");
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
      expect(i.customer.phone).toMatch(/^\+60 11-•••• \d{4}$/);
    }
    expect(JSON.stringify(body)).not.toMatch(/\+60110000/);
  });

  it("shows a past day's work once, as Jobs, with Farah's coating as a collected Job", async () => {
    const res = await board(await staff("owner"), at(cheras, "2026-11-28"));
    expect(res.status).toBe(200);
    const items = ((await res.json()) as Board).bays.flatMap((b) => b.items);
    expect(items.filter((i) => i.customer.name === "Farah Aziz").map((i) => [i.kind, i.status])).toEqual([
      ["job", "collected"],
    ]);
    expect(items.filter((i) => i.kind === "booking" && i.status !== "no_show")).toEqual([]);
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
      expect(i.customer.name).toMatch(/^\S+$/);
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
