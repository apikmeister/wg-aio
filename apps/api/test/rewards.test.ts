import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubRewards, RewardRedeemed } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json, overHttp, signInByOtp } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, NOW, problemType } from "./billing.js";
import { useDb } from "./db.js";

const pg = useDb();
const t = authApp(pg);
const { ids, SERVICE, staff, ownManager, makeClubCustomer, giveLots, lockedRace } = billingWorld(pg, t);
const { pointsOf } = overHttp(t);

type Site = "root" | "club" | "admin";
type Rewards = z.infer<typeof ClubRewards>;
type Redeemed = z.infer<typeof RewardRedeemed>;

const REWARD = {} as Record<"detailing20" | "freePolish" | "car500" | "retired", string>;
beforeAll(async () => {
  const rows = await pg.db
    .insert(s.reward)
    .values([
      {
        companyId: ids.detailing,
        name: { en: "RM20 off detailing", ms: "Diskaun RM20 untuk detailing" },
        description: { en: "One Voucher worth RM20 at any WG Detailing branch." },
        pointsCost: 400,
        voucherValueSen: 2000,
        active: true,
      },
      {
        companyId: ids.detailing,
        name: { en: "Free Fine Polish" },
        description: { en: "One Fine Polish, any Size Class." },
        pointsCost: 800,
        serviceId: SERVICE.polish,
        active: true,
      },
      {
        companyId: ids.automotives,
        name: { en: "RM500 off your next car" },
        description: { en: "One Voucher worth RM500 on a car from Wheelersgate Automotives." },
        pointsCost: 10000,
        voucherValueSen: 50000,
        active: true,
      },
      {
        companyId: ids.detailing,
        name: { en: "Retired Reward" },
        description: { en: "No longer offered." },
        pointsCost: 200,
        voucherValueSen: 1000,
        active: false,
      },
    ])
    .returning();
  [REWARD.detailing20, REWARD.freePolish, REWARD.car500, REWARD.retired] = rows.map((r) => r.id) as [
    string,
    string,
    string,
    string,
  ];
});

const rewardsOf = async (who: Cookie) => {
  const res = await t.get("club", "/api/club/rewards", { cookie: who.cookie });
  expect(res.status).toBe(200);
  return json<Rewards>(res);
};

// a refund clawback, which has no API yet, written to the ledger with the balance it leaves
async function clawedIntoDebt(customerId: string, points: number) {
  await pg.db.insert(s.pointsMovement).values({
    customerId,
    type: "clawback",
    category: "job_refund",
    points: -points,
    balanceAfter: -points,
    companyId: ids.detailing,
    at: NOW,
    sourceKey: `test:clawback:${uuid()}`,
  });
  await pg.db.update(s.customer).set({ pointsBalance: -points }).where(eq(s.customer.id, customerId));
}

const redeem = (id: string, who: Cookie) => t.post("club", `/api/club/rewards/${id}/redeem`, { cookie: who.cookie });

const auditActions = async (customerId: string) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string }>(
      "SELECT action, actor_login_id FROM audit_log WHERE customer_id = $1 ORDER BY id",
      [customerId],
    )
  ).rows;

describe("the Rewards catalogue", () => {
  it("lists the active Rewards of both Companies with their Points cost, and says an unused Voucher returns nothing", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2027-06-01" }]);
    const body = await rewardsOf(m);
    expect(body.rewards.map((r) => [r.id, r.name.en, r.company.name, r.pointsCost, r.covers, r.pointsShort])).toEqual([
      [REWARD.detailing20, "RM20 off detailing", "WG Detailing", 400, { valueSen: 2000 }, 0],
      [
        REWARD.freePolish,
        "Free Fine Polish",
        "WG Detailing",
        800,
        { service: { id: SERVICE.polish, name: { en: "Fine Polish" } } },
        0,
      ],
      [REWARD.car500, "RM500 off your next car", "Wheelersgate Automotives", 10000, { valueSen: 50000 }, 9000],
    ]);
    expect(body.rewards[0]).toMatchObject({
      name: { en: "RM20 off detailing", ms: "Diskaun RM20 untuk detailing" },
      description: { en: "One Voucher worth RM20 at any WG Detailing branch." },
      company: { id: ids.detailing, code: "wg_detailing" },
    });
    expect(body).toMatchObject({
      spendable: 1000,
      debt: 0,
      voucherMonths: 6,
      notice: { en: expect.stringMatching(/unused Voucher .*nothing/i), ms: expect.any(String) },
    });
  });
});

describe("getting a Reward", () => {
  it("spends the Points from the Lots that expire soonest and gives a Voucher that lasts 6 months", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [
      { points: 1000, expires: "2028-06-01" },
      { points: 600, expires: "2027-01-05" },
    ]);
    expect((await pointsOf(m)).expiringSoon).toEqual([
      { points: 600, expiresAt: expect.stringMatching(/^2027-01-05/) },
    ]);

    const res = await redeem(REWARD.freePolish, m);
    expect(res.status).toBe(201);
    const body = await json<Redeemed>(res);
    expect(body).toMatchObject({
      spendable: 800,
      voucher: {
        kind: "reward",
        status: "active",
        name: { en: "Free Fine Polish" },
        company: { id: ids.detailing, code: "wg_detailing", name: "WG Detailing" },
        covers: { service: { id: SERVICE.polish, name: { en: "Fine Polish" } } },
        pointsSpent: 800,
        // six months on the app's clock, not the wall clock
        expiresAt: "2027-06-12T00:00:00.000Z",
      },
    });

    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 800, spendable: 800, expiringSoon: [] });
    expect(
      points.movements.map((x) => [x.type, x.category, x.points, x.balanceAfter, x.company.name, x.label]),
    ).toEqual([["spend", "reward_redemption", -800, 800, "WG Detailing", "Spent on a Reward"]]);
    expect((await auditActions(m.customerId)).map((a) => a.action)).toEqual(["points.spend", "voucher.issue"]);
  });

  it("is refused without enough spendable Points: Pending Points don't count", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [
      { points: 300, expires: "2028-06-01" },
      { points: 600, expires: "2028-06-01", status: "pending" },
    ]);
    const res = await redeem(REWARD.detailing20, m);
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/not-enough-points");
    expect(await pointsOf(m)).toMatchObject({ balance: 300, spendable: 300, movements: [] });
    expect((await rewardsOf(m)).rewards.find((r) => r.id === REWARD.detailing20)).toMatchObject({ pointsShort: 100 });
  });

  it("is refused in Points Debt, whatever Lots are left", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2028-06-01" }]);
    await clawedIntoDebt(m.customerId, 200);
    expect(await rewardsOf(m)).toMatchObject({ spendable: 0, debt: 200 });

    const res = await redeem(REWARD.detailing20, m);
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/points-debt");
    expect((await pointsOf(m)).movements.map((x) => x.type)).toEqual(["clawback"]);
  });

  it("gives one Voucher when two requests race for the last Points", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 500, expires: "2028-06-01" }]);
    const results = await lockedRace(
      m.customerId,
      [() => redeem(REWARD.detailing20, m), () => redeem(REWARD.detailing20, m)],
      "customer",
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await pointsOf(m)).toMatchObject({ balance: 100, spendable: 100 });
  });

  it("is refused for a Reward that isn't offered any more, or doesn't exist", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2028-06-01" }]);
    for (const id of [REWARD.retired, uuid()]) expect((await redeem(id, m)).status).toBe(404);
    expect((await pointsOf(m)).balance).toBe(1000);
  });
});

describe("who can see and get Rewards", () => {
  const calls = (cookie?: string) => ({
    list: (site: Site = "club") => t.get(site, "/api/club/rewards", { cookie }),
    redeem: (site: Site = "club") => t.post(site, `/api/club/rewards/${REWARD.detailing20}/redeem`, { cookie }),
  });

  it("refuses an admin session, even the Owner's or that of a Staff member who is a Customer too", async () => {
    for (const who of [staff.owner, staff.desk, ownManager]) {
      const as = calls(who.cookie);
      expect((await as.list()).status).toBe(401);
      expect((await as.redeem()).status).toBe(401);
    }
    const as = calls();
    expect((await as.list()).status).toBe(401);
    expect((await as.redeem()).status).toBe(401);
  });

  it("refuses a club session on the other sites", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2028-06-01" }]);
    const as = calls(m.cookie);
    for (const site of ["admin", "root"] as const) {
      expect((await as.list(site)).status).toBe(403);
      expect((await as.redeem(site)).status).toBe(403);
    }
    expect((await pointsOf(m)).balance).toBe(1000);
  });

  it("lets a Staff member get a Reward as a Customer, with their own Points", async () => {
    const [me] = await pg.db.select().from(s.customer).where(eq(s.customer.id, ownManager.customerId));
    const own = await signInByOtp(t, pg.db, me!.phone);
    await giveLots(ownManager.customerId, [{ points: 500, expires: "2028-06-01" }]);
    const res = await redeem(REWARD.detailing20, own);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ spendable: 100 });
  });

  it("rejects invalid input against the contract", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2028-06-01" }]);
    for (const res of [
      await t.post("club", "/api/club/rewards/not-a-uuid/redeem", { cookie: m.cookie }),
      await t.post("club", `/api/club/rewards/${REWARD.detailing20}/redeem?customerId=${uuid()}`, { cookie: m.cookie }),
      await t.get("club", `/api/club/rewards?customerId=${uuid()}`, { cookie: m.cookie }),
    ]) {
      expect(res.status).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    expect((await pointsOf(m)).balance).toBe(1000);
  });
});
