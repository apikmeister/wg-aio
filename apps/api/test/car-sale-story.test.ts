import { beforeAll, describe, expect, it } from "vitest";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { freshIp, json, myt, overHttp, sessionCookie, signInByOtp } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO, gatedApp } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

// the seeded story: Marcus sells Tan Mei Ling the C200, and she has no record yet
const pg = useDb();
let resetService: DemoReset;
const t = gatedApp(pg, () => ({ demoReset: (ctx) => resetService(ctx), storage: memoryStorage().storage }));
const { inbox, pointsOf, tierOf } = overHttp(t);

const TAN = "+601100001002";
let marcus: string;

type Listing = { id: string; status: string; priceSen: number; vehicle: { make: string; model: string; year: number } };

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" } })).status).toBe(200);
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: "marcus@example.test", password: DEMO.personaPassword },
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  marcus = sessionCookie(res)!;
}, 120_000);

describe("the car sale in the demo story", () => {
  it("sells Tan Mei Ling the C200 at full price: 1,688 Automotives Points, Pending until 26 Dec, still Silver", async () => {
    const as = { cookie: marcus };
    const available = await t.get("admin", "/api/admin/showroom/listings?status=available", as);
    const cars = (await json<{ listings: Listing[] }>(available)).listings;
    expect(cars).toHaveLength(6);
    const c200 = cars.find((l) => l.vehicle.model === "C200 Avantgarde")!;
    expect(c200).toMatchObject({ priceSen: 16_880_000, vehicle: { make: "Mercedes-Benz", year: 2021 } });

    const lookup = await t.post("admin", "/api/admin/showroom/buyer-lookup", { ...as, body: { phone: TAN } });
    expect(await json(lookup)).toEqual({ status: "not_found" });
    const made = await t.post("admin", "/api/admin/customers", {
      ...as,
      body: { phone: TAN, name: "Tan Mei Ling", messageLanguage: "zh-CN" },
    });
    expect(made.status).toBe(201);
    const tan = await json<{ id: string }>(made);

    const choice = { listingId: c200.id, buyerCustomerId: tan.id, points: 0 };
    const preview = await t.post("admin", "/api/admin/showroom/sales/preview", { ...as, body: choice });
    expect(await json(preview)).toMatchObject({ netSen: 16_880_000, pointsToEarn: 1688, maxPoints: 0 });
    const sold = await t.post("admin", "/api/admin/showroom/sales", {
      ...as,
      body: {
        ...choice,
        payments: [
          { method: "bank_transfer", amountSen: 3_376_000, reference: "TT-C200-1" },
          { method: "financing", amountSen: 13_504_000, reference: "LN-C200-2" },
        ],
      },
    });
    expect(sold.status).toBe(201);
    expect(await json(sold)).toMatchObject({ pointsEarned: 1688, pointsAvailableAt: myt("2026-12-26 08:00") });

    const left = await t.get("admin", "/api/admin/showroom/listings?status=available", as);
    expect((await json<{ listings: Listing[] }>(left)).listings.map((l) => l.id)).not.toContain(c200.id);
    expect((await inbox(tan.id)).map((m) => m.event)).toEqual(["points.earned", "club.invite"]);
    const mine = await json<{ sales: { car: { title: string }; buyer: { name: string }; pointsGiven: number }[] }>(
      await t.get("admin", "/api/admin/showroom/my-sales", as),
    );
    expect(mine.sales.map((s) => [s.car.title, s.buyer.name, s.pointsGiven])[0]).toEqual([
      "2021 Mercedes-Benz C200 Avantgarde",
      "Tan Mei Ling",
      1688,
    ]);
    expect(mine.sales.length).toBeGreaterThan(1);

    const her = await signInByOtp(t, pg.db, TAN);
    expect(her.me.customerId).toBe(tan.id);
    expect(await pointsOf(her)).toMatchObject({
      pendingTotal: 1688,
      pending: [{ points: 1688, availableAt: myt("2026-12-26 08:00") }],
    });
    expect(await tierOf(her)).toMatchObject({ tier: "silver", qualifying: 1688 });
    const garage = await t.get("club", "/api/club/vehicles", { cookie: her.cookie });
    expect((await json<{ vehicles: { model: string }[] }>(garage)).vehicles.map((v) => v.model)).toEqual([
      "C200 Avantgarde",
    ]);
  });
});
