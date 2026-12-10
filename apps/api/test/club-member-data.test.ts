import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubHome, ClubRewards, Garage, OwnedVehicleDetail } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { createDemoReset } from "../src/demo/reset.js";
import { authApp, signInByOtp } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO } from "./demo-support.js";
import { config } from "./support.js";

const pg = useDb();
const t = authApp(pg);

const RAJESH = "+601100001004";
const FARAH = "+601100001006";

let rajesh: string;
let farah: string;

beforeAll(async () => {
  const reset = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  expect((await reset({ clientIp: "203.0.113.7" })).ok).toBe(true);
  rajesh = (await signInByOtp(t, pg.db, RAJESH)).cookie;
  farah = (await signInByOtp(t, pg.db, FARAH)).cookie;
}, 180_000);

const read = async <T>(cookie: string, path: string) => {
  const res = await t.get("club", path, { cookie });
  expect(res.status, path).toBe(200);
  return (await res.json()) as T;
};
const home = (cookie: string) => read<z.infer<typeof ClubHome>>(cookie, "/api/club/home");
const rewards = (cookie: string) => read<z.infer<typeof ClubRewards>>(cookie, "/api/club/rewards");
const garage = (cookie: string) => read<z.infer<typeof Garage>>(cookie, "/api/club/vehicles");

// moves the Demo Clock for the reads inside, then puts it back
async function atDemoTime(at: Date, reads: () => Promise<void>) {
  const [row] = await pg.db.select({ offset: s.demoState.clockOffsetMs }).from(s.demoState);
  const set = (ms: number) => pg.owner.query("UPDATE demo_state SET clock_offset_ms = $1 WHERE id = 1", [ms]);
  await set(at.getTime() - t.now().getTime());
  try {
    await reads();
  } finally {
    await set(row!.offset);
  }
}

const owned = <T extends { ownership: string }>(vehicles: T[]) =>
  vehicles.filter((v): v is Extract<T, { ownership: "owned" }> => v.ownership === "owned");

describe("the Care Reminder on each car", () => {
  it("marks Rajesh's Myvi overdue on Home, in the Garage and on the car", async () => {
    const overdue = { dueOn: "2026-09-02", paused: false, overdue: true };
    const [myvi] = owned((await home(rajesh)).vehicles);
    expect(myvi).toMatchObject({ plate: "BNM 4417", careReminder: overdue });
    expect(owned((await garage(rajesh)).vehicles)[0]).toMatchObject({ plate: "BNM 4417", careReminder: overdue });
    const detail = await read<z.infer<typeof OwnedVehicleDetail>>(rajesh, `/api/club/vehicles/${myvi!.id}`);
    expect(detail.careReminder).toEqual(overdue);
  });

  it("goes by the Demo Clock: on 2 Sept the Myvi is due, not overdue", async () => {
    await atDemoTime(new Date("2026-09-02T02:00:00Z"), async () => {
      const [myvi] = owned((await home(rajesh)).vehicles);
      expect(myvi!.careReminder).toEqual({ dueOn: "2026-09-02", paused: false, overdue: false });
      expect(owned((await garage(rajesh)).vehicles)[0]!.careReminder?.overdue).toBe(false);
    });
  });
});

const customerIdOf = async (phone: string) =>
  (await pg.db.select({ id: s.customer.id }).from(s.customer).where(eq(s.customer.phone, phone)))[0]!.id;

describe("Points held back", () => {
  const frozen = { points: 1050, reason: "refund_request", until: null };

  it("explains Farah's 0 on Home: 1,050 frozen by a Refund Request", async () => {
    const { points } = await home(farah);
    expect(points.spendable).toBe(0);
    expect(points.held).toEqual([frozen]);
  });

  it("explains it on Rewards too, where every Reward stays out of reach", async () => {
    const body = await rewards(farah);
    expect(body.spendable).toBe(0);
    expect(body.held).toEqual([frozen]);
    expect(body.rewards.length).toBeGreaterThan(0);
    for (const r of body.rewards) expect(r).toMatchObject({ canGet: false, pointsShort: r.pointsCost });
  });

  it("shows Points held for a payment in progress, until the hold lets go", async () => {
    const customerId = await customerIdOf(RAJESH);
    const [lot] = await pg.db
      .select({ id: s.pointsLot.id })
      .from(s.pointsLot)
      .where(eq(s.pointsLot.customerId, customerId))
      .limit(1);
    const until = new Date(t.now().getTime() + 15 * 60_000);
    const [hold] = await pg.db
      .insert(s.pointsHold)
      .values({ customerId, points: 200, expiresAt: until, status: "held" })
      .returning();
    await pg.db.insert(s.pointsHoldLot).values({ holdId: hold!.id, lotId: lot!.id, points: 200 });
    try {
      const held = [{ points: 200, reason: "payment", until: until.toISOString() }];
      expect((await home(rajesh)).points.held).toEqual(held);
      expect((await rewards(rajesh)).held).toEqual(held);
    } finally {
      await pg.db.update(s.pointsHold).set({ status: "released" }).where(eq(s.pointsHold.id, hold!.id));
    }
    expect((await home(rajesh)).points.held).toEqual([]);
  });
});
