import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubRewards, RewardRedeemed } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json, overHttp } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld } from "./billing.js";
import { useDb } from "./db.js";

const pg = useDb();
const t = authApp(pg);
const { ids, SERVICE, makeClubCustomer, giveLots } = billingWorld(pg, t);
const { pointsOf } = overHttp(t);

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
});
