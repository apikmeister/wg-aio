import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubRewards, ClubVouchers, RewardRedeemed, VoucherCancelled } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json, overHttp, signInByOtp } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, NOW, PIN, problemType } from "./billing.js";
import type { Who } from "./billing.js";
import { useDb } from "./db.js";
import { scanQr } from "./qr.js";

const pg = useDb();
const t = authApp(pg);
const { ids, SERVICE, staff, ownManager, makeClubCustomer, makeJob, giveLots, setManagerPins, lockedRace } =
  billingWorld(pg, t);
const { pointsOf, tierOf } = overHttp(t);

beforeAll(setManagerPins);

type Site = "root" | "club" | "admin";
type Rewards = z.infer<typeof ClubRewards>;
type Redeemed = z.infer<typeof RewardRedeemed>;
type Wallet = z.infer<typeof ClubVouchers>;
type Cancelled = z.infer<typeof VoucherCancelled>;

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

const walletOf = async (who: Cookie) => {
  const res = await t.get("club", "/api/club/vouchers", { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<Wallet>(res)).vouchers;
};

// a Voucher in a state the API can't put it in, or the welcome one a car sale gives
async function voucherFor(customerId: string, over: Partial<typeof s.voucher.$inferInsert> = {}) {
  const [row] = await pg.db
    .insert(s.voucher)
    .values({
      customerId,
      companyId: ids.detailing,
      rewardId: REWARD.detailing20,
      kind: "reward",
      covers: { valueSen: 2000 },
      pointsSpent: 400,
      tokenHash: Buffer.from(uuid()),
      expiresAt: new Date(myt("2027-03-01 12:00")),
      status: "active",
      ...over,
    })
    .returning();
  return row!;
}

const welcomeFor = (customerId: string, expires = "2027-01-20 12:00") =>
  voucherFor(customerId, {
    kind: "welcome_ceramic",
    rewardId: null,
    pointsSpent: 0,
    covers: { serviceId: SERVICE.coating },
    expiresAt: new Date(myt(expires)),
  });

// Front Desk scans a QR at a Ready Job's counter; the Voucher it finds, if it fits the bill
async function counterScan(jobId: string, voucherToken: string) {
  const res = await t.post("admin", `/api/admin/jobs/${jobId}/voucher-scan`, {
    cookie: staff.desk.cookie,
    body: { voucherToken },
  });
  return { status: res.status, id: res.status === 200 ? (await json<{ id: string }>(res)).id : undefined };
}

// Sales sells a made-up Stock car to the Customer, paid in full by bank transfer
async function sellCar(buyerCustomerId: string) {
  const [car] = await pg.db
    .insert(s.vehicle)
    .values({ make: "Perodua", model: "Ativa", year: 2023, colour: "White", sizeClass: "M", isStock: true })
    .returning();
  const [listing] = await pg.db
    .insert(s.listing)
    .values({
      vehicleId: car!.id,
      priceSen: 7_000_000,
      description: { en: "2023 Perodua Ativa, White." },
      body: "SUV",
      transmission: "Automatic",
      mileageKm: 21000,
      status: "available",
      published: true,
    })
    .returning();
  const res = await t.post("admin", "/api/admin/showroom/sales", {
    cookie: staff.sales.cookie,
    body: {
      listingId: listing!.id,
      buyerCustomerId,
      points: 0,
      payments: [{ method: "bank_transfer", amountSen: 7_000_000, reference: "TT-ATIVA-1" }],
    },
  });
  expect(res.status).toBe(201);
  return json<{ welcomeVoucher: { id: string } }>(res);
}

describe("the Rewards catalogue", () => {
  it("lists the active Rewards of both Companies with their Points cost, and says an unused Voucher returns nothing", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2027-06-01" }]);
    const body = await rewardsOf(m);
    expect(
      body.rewards.map((r) => [r.id, r.name.en, r.company.name, r.pointsCost, r.covers, r.pointsShort, r.canGet]),
    ).toEqual([
      [REWARD.detailing20, "RM20 off detailing", "WG Detailing", 400, { valueSen: 2000 }, 0, true],
      [
        REWARD.freePolish,
        "Free Fine Polish",
        "WG Detailing",
        800,
        { service: { id: SERVICE.polish, name: { en: "Fine Polish" } } },
        0,
        true,
      ],
      [REWARD.car500, "RM500 off your next car", "Wheelersgate Automotives", 10000, { valueSen: 50000 }, 9000, false],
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
    const catalogue = await rewardsOf(m);
    expect(catalogue).toMatchObject({ spendable: 0, debt: 200 });
    expect(catalogue.rewards.map((r) => r.canGet)).toEqual([false, false, false]);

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

describe("the Voucher wallet", () => {
  it("shows the Customer's own Vouchers with where each is used, its expiry and status, usable ones first", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 10400, expires: "2028-06-01" }]);
    const car = (await json<Redeemed>(await redeem(REWARD.car500, m))).voucher;
    const twenty = (await json<Redeemed>(await redeem(REWARD.detailing20, m))).voucher;
    const welcome = await welcomeFor(m.customerId);
    const used = await voucherFor(m.customerId, {
      status: "used",
      usedOnCarSaleId: uuid(),
      expiresAt: new Date(myt("2027-02-01 12:00")),
    });
    const cancelled = await voucherFor(m.customerId, { status: "cancelled" });
    // the nightly run hasn't marked it yet
    const lapsed = await voucherFor(m.customerId, { expiresAt: new Date(myt("2026-12-11 12:00")) });
    const other = await makeClubCustomer();
    const theirs = await voucherFor(other.customerId);

    const wallet = await walletOf(m);
    expect(wallet.map((v) => [v.id, v.status, v.company.code, v.expiresAt, v.qrSvg === null])).toEqual([
      [welcome.id, "active", "wg_detailing", "2027-01-20T04:00:00.000Z", false],
      [car.id, "active", "wg_automotives", "2027-06-12T00:00:00.000Z", false],
      [twenty.id, "active", "wg_detailing", "2027-06-12T00:00:00.000Z", false],
      [cancelled.id, "cancelled", "wg_detailing", "2027-03-01T04:00:00.000Z", true],
      [used.id, "used", "wg_detailing", "2027-02-01T04:00:00.000Z", true],
      [lapsed.id, "expired", "wg_detailing", "2026-12-11T04:00:00.000Z", true],
    ]);
    expect(wallet.find((v) => v.id === welcome.id)).toMatchObject({
      kind: "welcome_ceramic",
      name: null,
      company: { id: ids.detailing, name: "WG Detailing" },
      covers: { service: { id: SERVICE.coating, name: { en: "Ceramic Coating" } } },
      pointsSpent: 0,
    });
    expect(wallet.find((v) => v.id === car.id)).toMatchObject({
      kind: "reward",
      name: { en: "RM500 off your next car" },
      company: { id: ids.automotives, name: "Wheelersgate Automotives" },
      covers: { valueSen: 50000 },
      pointsSpent: 10000,
    });
    expect((await walletOf(other)).map((v) => v.id)).toEqual([theirs.id]);
  });

  it("is empty for a Customer with no Vouchers", async () => {
    expect(await walletOf(await makeClubCustomer())).toEqual([]);
  });

  it("draws a QR holding an opaque token, the same on every fetch, that the counter scans to that Voucher", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 400, expires: "2028-06-01" }]);
    const redeemed = (await json<Redeemed>(await redeem(REWARD.detailing20, m))).voucher;
    const job = await makeJob({ customerId: m.customerId, step: "ready" });

    const token = await scanQr(redeemed.qrSvg!);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token).not.toContain(redeemed.id);
    const [shown] = await walletOf(m);
    expect(await scanQr(shown!.qrSvg!)).toBe(token);
    expect(await counterScan(job.id, token)).toEqual({ status: 200, id: redeemed.id });
    expect(await counterScan(job.id, `${token.slice(0, -1)}x`)).toEqual({ status: 422, id: undefined });
  });

  it("gives a car buyer's welcome Voucher a QR the counter takes", async () => {
    const m = await makeClubCustomer();
    const sold = await sellCar(m.customerId);
    const job = await makeJob({ customerId: m.customerId, step: "ready" });

    const [welcome] = await walletOf(m);
    expect(welcome).toMatchObject({ id: sold.welcomeVoucher.id, kind: "welcome_ceramic", status: "active" });
    expect(await counterScan(job.id, await scanQr(welcome!.qrSvg!))).toEqual({ status: 200, id: welcome!.id });
  });
});

const cancelBody = (approver: Who, pin = PIN, reason = "Picked the wrong Reward") => ({
  approverLoginId: approver.id,
  pin,
  reason,
});
const cancel = (id: string, body: unknown, who: Cookie = staff.desk, site: Site = "admin") =>
  t.post(site, `/api/admin/vouchers/${id}/cancel`, { cookie: who.cookie, body });

// a Customer who got the RM20 Reward with all their Points
async function redeemedTwenty() {
  const m = await makeClubCustomer();
  await giveLots(m.customerId, [{ points: 400, expires: "2028-06-01" }]);
  const { voucher } = await json<Redeemed>(await redeem(REWARD.detailing20, m));
  return { m, voucher };
}

describe("cancelling a Voucher", () => {
  it("takes a manager's PIN, and the Points come back as a new 90-day Lot that doesn't count toward Tier", async () => {
    const { m, voucher } = await redeemedTwenty();
    const qualifying = (await tierOf(m)).qualifying;

    const res = await cancel(voucher.id, cancelBody(staff.manager));
    expect(res.status).toBe(200);
    expect(await json<Cancelled>(res)).toEqual({
      voucher: { id: voucher.id, status: "cancelled" },
      returnedLot: {
        id: expect.any(String),
        points: 400,
        debtRepaid: 0,
        expiresAt: "2027-03-12T00:00:00.000Z",
        qualifying: false,
      },
    });

    expect(await walletOf(m)).toEqual([expect.objectContaining({ id: voucher.id, status: "cancelled", qrSvg: null })]);
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 400, spendable: 400 });
    expect(points.movements[0]).toMatchObject({
      type: "return",
      category: "voucher_cancelled",
      points: 400,
      balanceAfter: 400,
      label: "Returned from a cancelled Voucher",
    });
    expect((await tierOf(m)).qualifying).toBe(qualifying);

    const { rows } = await pg.owner.query(
      "SELECT actor_login_id, approver_login_id, branch_id, reason, before, after FROM audit_log WHERE action = 'voucher.cancel' AND target_id = $1",
      [voucher.id],
    );
    expect(rows).toEqual([
      {
        actor_login_id: staff.desk.id,
        approver_login_id: staff.manager.id,
        branch_id: ids.branch,
        reason: "Picked the wrong Reward",
        before: { status: "active" },
        after: expect.objectContaining({ status: "cancelled", returnedPoints: 400 }),
      },
    ]);
  });

  it("pays off Points Debt from the returned Points first, and says what the Lot really holds", async () => {
    const { m, voucher } = await redeemedTwenty();
    await clawedIntoDebt(m.customerId, 150);

    const res = await cancel(voucher.id, cancelBody(staff.manager));
    expect(res.status).toBe(200);
    expect((await json<Cancelled>(res)).returnedLot).toMatchObject({ points: 250, debtRepaid: 150 });
    expect(await pointsOf(m)).toMatchObject({ balance: 250, spendable: 250, debt: 0 });

    const { rows } = await pg.owner.query<{ action: string; after: Record<string, unknown> }>(
      "SELECT action, after FROM audit_log WHERE customer_id = $1 AND action IN ('points.debt_repay', 'points.return', 'voucher.cancel') ORDER BY id",
      [m.customerId],
    );
    expect(rows).toEqual([
      { action: "points.debt_repay", after: expect.objectContaining({ repaid: 150 }) },
      { action: "points.return", after: expect.objectContaining({ points: 250, debtRepaid: 150 }) },
      { action: "voucher.cancel", after: expect.objectContaining({ returnedPoints: 250, debtRepaid: 150 }) },
    ]);
  });

  it("takes the Owner's own PIN, and a Branch Manager's own PIN at their own screen", async () => {
    const first = await redeemedTwenty();
    expect((await cancel(first.voucher.id, cancelBody(staff.owner), staff.owner)).status).toBe(200);
    const second = await redeemedTwenty();
    expect((await cancel(second.voucher.id, cancelBody(staff.manager), staff.manager)).status).toBe(200);
    for (const { m } of [first, second]) expect((await pointsOf(m)).balance).toBe(400);
  });

  it("cancels a welcome Voucher, which cost no Points, so none come back", async () => {
    const m = await makeClubCustomer();
    const welcome = await welcomeFor(m.customerId);
    const res = await cancel(welcome.id, cancelBody(staff.manager));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ voucher: { id: welcome.id, status: "cancelled" }, returnedLot: null });
    expect(await pointsOf(m)).toMatchObject({ balance: 0, movements: [] });
  });

  it("refuses a used, expired or already cancelled Voucher", async () => {
    const m = await makeClubCustomer();
    const refused = [
      await voucherFor(m.customerId, { status: "used", usedOnCarSaleId: uuid() }),
      await voucherFor(m.customerId, { status: "expired" }),
      // its time is up, though the nightly run hasn't marked it
      await voucherFor(m.customerId, { expiresAt: new Date(myt("2026-12-11 12:00")) }),
      await voucherFor(m.customerId, { status: "cancelled" }),
    ];
    for (const v of refused) {
      const res = await cancel(v.id, cancelBody(staff.manager));
      expect(res.status).toBe(409);
      expect(await problemType(res)).toBe("/problems/voucher-not-cancellable");
    }
    const { voucher } = await redeemedTwenty();
    expect((await cancel(voucher.id, cancelBody(staff.manager))).status).toBe(200);
    const again = await cancel(voucher.id, cancelBody(staff.manager));
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/voucher-not-cancellable");
    expect(await pointsOf(m)).toMatchObject({ balance: 0, movements: [] });
  });

  it("returns the Points once when two cancels race", async () => {
    const { m, voucher } = await redeemedTwenty();
    const results = await lockedRace(
      m.customerId,
      [() => cancel(voucher.id, cancelBody(staff.manager)), () => cancel(voucher.id, cancelBody(staff.owner))],
      "customer",
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await pointsOf(m)).movements.map((x) => [x.type, x.points])).toEqual([
      ["return", 400],
      ["spend", -400],
    ]);
  });

  it("refuses a wrong PIN, leaving the Voucher as it was", async () => {
    const { m, voucher } = await redeemedTwenty();
    const res = await cancel(voucher.id, cancelBody(staff.manager, "000000"));
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ type: "/problems/wrong-pin", attemptsLeft: 4 });
    expect((await walletOf(m))[0]).toMatchObject({ id: voucher.id, status: "active" });
  });

  it("refuses an approver who isn't a manager of the actor's Branch, or whose own Customer it is", async () => {
    const { m, voucher } = await redeemedTwenty();
    const refused: [string, Who, Cookie][] = [
      ["another Branch's Manager", staff.otherManager, staff.desk],
      ["Front Desk", staff.desk, staff.desk],
      ["a Detailer", staff.detailer, staff.desk],
      ["nobody", { id: uuid(), cookie: "" }, staff.desk],
      // the Owner's screen belongs to no Branch
      ["a Branch Manager at the Owner's screen", staff.manager, staff.owner],
    ];
    for (const [who, approver, actor] of refused) {
      const res = await cancel(voucher.id, cancelBody(approver), actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/approver-not-allowed");
    }
    const own = await voucherFor(ownManager.customerId);
    const res = await cancel(own.id, cancelBody(ownManager));
    expect(res.status).toBe(403);
    expect(await problemType(res)).toBe("/problems/approver-not-allowed");
    expect((await walletOf(m))[0]).toMatchObject({ id: voucher.id, status: "active" });
  });

  it("refuses a Detailer, Sales, staff whose own Customer it is, and the wrong site", async () => {
    const { m, voucher } = await redeemedTwenty();
    const own = await voucherFor(ownManager.customerId);
    const refused: [string, Cookie, string][] = [
      ["the Detailer", staff.detailer, voucher.id],
      ["Sales", staff.sales, voucher.id],
      ["a Manager whose own Customer it is", ownManager, own.id],
    ];
    for (const [who, actor, id] of refused) {
      const res = await cancel(id, cancelBody(staff.owner), actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await cancel(voucher.id, cancelBody(staff.manager), staff.desk, "club")).status).toBe(403);
    expect((await cancel(voucher.id, cancelBody(staff.manager), m, "club")).status).toBe(403);
    expect((await cancel(voucher.id, cancelBody(staff.manager), m)).status).toBe(401);
    expect((await cancel(voucher.id, cancelBody(staff.manager), {})).status).toBe(401);
    expect((await cancel(uuid(), cancelBody(staff.manager))).status).toBe(404);
    expect((await walletOf(m))[0]).toMatchObject({ id: voucher.id, status: "active" });
  });

  it("rejects invalid input against the contract", async () => {
    const { m, voucher } = await redeemedTwenty();
    for (const body of [
      {},
      { ...cancelBody(staff.manager), pin: "12345" },
      { ...cancelBody(staff.manager), pin: "12345a" },
      { ...cancelBody(staff.manager), reason: "   " },
      { ...cancelBody(staff.manager), reason: "x".repeat(501) },
      { ...cancelBody(staff.manager), approverLoginId: "manager" },
      { ...cancelBody(staff.manager), points: 400 },
    ]) {
      const res = await cancel(voucher.id, body);
      expect(res.status).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    expect((await cancel("nope", cancelBody(staff.manager))).status).toBe(400);
    expect((await walletOf(m))[0]).toMatchObject({ id: voucher.id, status: "active" });
  });
});

describe("who can see and get Rewards", () => {
  const calls = (cookie?: string) => ({
    list: (site: Site = "club") => t.get(site, "/api/club/rewards", { cookie }),
    redeem: (site: Site = "club") => t.post(site, `/api/club/rewards/${REWARD.detailing20}/redeem`, { cookie }),
    wallet: (site: Site = "club") => t.get(site, "/api/club/vouchers", { cookie }),
  });

  it("refuses an admin session, even the Owner's or that of a Staff member who is a Customer too", async () => {
    for (const who of [staff.owner, staff.desk, ownManager, {}] as Cookie[]) {
      const as = calls(who.cookie);
      expect((await as.list()).status).toBe(401);
      expect((await as.redeem()).status).toBe(401);
      expect((await as.wallet()).status).toBe(401);
    }
  });

  it("refuses a club session on the other sites", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2028-06-01" }]);
    const as = calls(m.cookie);
    for (const site of ["admin", "root"] as const) {
      expect((await as.list(site)).status).toBe(403);
      expect((await as.redeem(site)).status).toBe(403);
      expect((await as.wallet(site)).status).toBe(403);
    }
    expect((await pointsOf(m)).balance).toBe(1000);
  });

  it("lets a Staff member get a Reward as a Customer, with their own Points", async () => {
    const [me] = await pg.db.select().from(s.customer).where(eq(s.customer.id, ownManager.customerId));
    const own = await signInByOtp(t, pg.db, me!.phone);
    await giveLots(ownManager.customerId, [{ points: 500, expires: "2028-06-01" }]);
    const res = await redeem(REWARD.detailing20, own);
    expect(res.status).toBe(201);
    const body = await json<Redeemed>(res);
    expect(body.spendable).toBe(100);
    expect((await walletOf(own)).map((v) => v.id)).toContain(body.voucher.id);
  });

  it("rejects invalid input against the contract", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 1000, expires: "2028-06-01" }]);
    for (const res of [
      await t.post("club", "/api/club/rewards/not-a-uuid/redeem", { cookie: m.cookie }),
      await t.post("club", `/api/club/rewards/${REWARD.detailing20}/redeem?customerId=${uuid()}`, { cookie: m.cookie }),
      await t.get("club", `/api/club/rewards?customerId=${uuid()}`, { cookie: m.cookie }),
      await t.get("club", `/api/club/vouchers?customerId=${uuid()}`, { cookie: m.cookie }),
    ]) {
      expect(res.status).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    expect((await pointsOf(m)).balance).toBe(1000);
  });
});
