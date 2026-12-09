import { beforeAll, describe, expect, it } from "vitest";
import { dueJobs } from "../src/bootstrap.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { createDueRunner } from "../src/due/runner.js";
import { myt, overHttp, signInByOtp } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO, gatedApp } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

// the seeded story on the Demo Clock, which only moves forward
const pg = useDb();
const bucket = memoryStorage();
let resetService: DemoReset;
const t = gatedApp(pg, (d) => ({
  demoReset: (ctx) => resetService(ctx),
  storage: bucket.storage,
  runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage })),
}));
const { clockTo, pointsOf, tierOf } = overHttp(t);

const RAJESH = "+601100001004";
const LIM = "+601100001005";
let rajesh: { cookie: string };
let lim: { cookie: string };

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" } });
  expect(res.status).toBe(200);
  rajesh = await signInByOtp(t, pg.db, RAJESH);
  lim = await signInByOtp(t, pg.db, LIM);
}, 120_000);

describe("Rajesh's 400 Points, which expire on 20 Dec", () => {
  const his400 = { points: 400, expiresAt: myt("2026-12-20 12:00") };

  it("stay spendable and expiring soon through the 20th, until the 00:05 run", async () => {
    const before = await pointsOf(rajesh);
    expect(before.expiringSoon).toContainEqual(his400);
    for (const at of ["2026-12-20 12:00", "2026-12-21 00:04"]) {
      await clockTo(at);
      const now = await pointsOf(rajesh);
      expect(now, at).toMatchObject({ balance: before.balance, spendable: before.spendable });
      expect(now.expiringSoon, at).toContainEqual(his400);
    }
  });

  it("go at 00:05 on the 21st, from the balance, what can be spent and the expiring list together", async () => {
    const before = await pointsOf(rajesh);
    await clockTo("2026-12-21 00:05");
    const after = await pointsOf(rajesh);
    expect(after).toMatchObject({ balance: before.balance - 400, spendable: before.spendable - 400 });
    expect(after.expiringSoon).not.toContainEqual(his400);
    expect(after.movements[0]).toMatchObject({ type: "expire", points: -400, at: myt("2026-12-21 00:05") });
  });
});

describe("Lim's invited Black", () => {
  // three months of the whole seed's scheduled work in one move
  it("is held until 10:00 on 1 Mar 2027, so the check at 00:15 that day leaves it", { timeout: 60_000 }, async () => {
    await clockTo("2027-03-01 00:15");
    expect(await tierOf(lim)).toMatchObject({ tier: "black", heldUntil: myt("2027-03-01 10:00") });
    await clockTo("2027-03-01 10:00");
    expect(await tierOf(lim)).toMatchObject({ tier: "black", heldUntil: null });
  });
});
