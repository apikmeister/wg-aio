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

type Options = {
  branchId: string;
  sizeClass: string;
  services: {
    id: string;
    code: string;
    name: { en: string };
    isAddOn: boolean;
    priceSen: number;
    durationMin: number;
  }[];
  addOnRules: { requires: { serviceId: string; anyOf: string[] }[]; atMostOne: string[][] };
  termsVersion: number | null;
};

let access: { root: string; club: string; admin: string };
let cheras: string;
let oldKlang: string;

async function staff(key: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: `${key}@example.test`, password: DEMO.personaPassword },
    cookie: access.admin,
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  return both(access.admin, sessionCookie(res));
}

const options = (cookie: string, query: string, site: "admin" | "club" | "root" = "admin") =>
  t.get(site, `/api/admin/walk-ins/options?${query}`, { cookie });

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
  const { rows } = await pg.owner.query<{ id: string; code: string }>("SELECT id, code FROM branch");
  cheras = rows.find((r) => r.code === "chr")!.id;
  oldKlang = rows.find((r) => r.code === "okr")!.id;
}, 180_000);

describe("GET /api/admin/walk-ins/options", () => {
  it("lists what the Branch offers, priced for the Size Class, with the Booking Terms version to accept", async () => {
    const res = await options(await staff("nadia"), `branchId=${cheras}&sizeClass=M`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Options;
    expect(body).toMatchObject({ branchId: cheras, sizeClass: "M", termsVersion: 2 });

    const headlights = body.services.find((s) => s.code === "headlight_restoration");
    expect(headlights).toMatchObject({ priceSen: 24000, durationMin: 90, isAddOn: false });
    expect(body.services.find((s) => s.code === "hydro_sealant")).toMatchObject({ isAddOn: true });
    // PPF and window film are priced by Quotation, so a Walk-in can't have them
    expect(body.services.some((s) => s.code.endsWith("ppf") || s.code === "window_film")).toBe(false);

    const ceramic = body.services.find((s) => s.code === "ceramic_coating")!;
    const polishes = body.services.filter((s) => s.code.endsWith("_polish")).map((s) => s.id);
    expect(body.addOnRules.requires).toContainEqual({ serviceId: ceramic.id, anyOf: expect.arrayContaining(polishes) });
    expect(body.addOnRules.atMostOne).toContainEqual(expect.arrayContaining(polishes));
  });

  it("prices for the Size Class asked for", async () => {
    const res = await options(await staff("owner"), `branchId=${oldKlang}&sizeClass=XL`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Options;
    expect(body.services.find((s) => s.code === "headlight_restoration")).toMatchObject({
      priceSen: 32000,
      durationMin: 120,
    });
  });

  it("is refused to a Detailer, Sales, another Branch's staff, and other sites", async () => {
    for (const key of ["weijie", "marcus", "kavitha"]) {
      expect((await options(await staff(key), `branchId=${cheras}&sizeClass=M`)).status, key).toBe(403);
    }
    const owner = await staff("owner");
    expect((await options(both(access.club, owner), `branchId=${cheras}&sizeClass=M`, "club")).status).toBe(403);
    expect((await options(access.admin, `branchId=${cheras}&sizeClass=M`)).status).toBe(401);

    const phone = "+601100001001";
    const ip = freshIp();
    await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: access.club, ip });
    const verified = await t.post("club", "/api/club/auth/verify", {
      body: { phone, code: await latestCode(pg.db, phone) },
      cookie: access.club,
      ip,
    });
    expect((await options(both(access.admin, sessionCookie(verified)), `branchId=${cheras}&sizeClass=M`)).status).toBe(
      401,
    );
  });

  it("rejects invalid input against the contract, and a Branch that doesn't exist", async () => {
    const owner = await staff("owner");
    for (const query of [`branchId=${cheras}`, `branchId=${cheras}&sizeClass=XXL`, "branchId=chr&sizeClass=M"]) {
      expect((await options(owner, query)).status, query).toBe(400);
    }
    const nowhere = "0193b6c0-0000-7000-8000-000000000999";
    expect((await options(owner, `branchId=${nowhere}&sizeClass=M`)).status).toBe(404);
  });
});
