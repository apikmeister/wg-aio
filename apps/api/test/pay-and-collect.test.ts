import { and, eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import { sha256 } from "../src/auth/tokens.js";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff, signInStaff } from "./auth-support.js";
import { billingWorld, NOW, problemType } from "./billing.js";
import type { ClubCustomer, Who } from "./billing.js";
import { useDb } from "./db.js";
import { makeVehicle } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
const {
  ids,
  SERVICE,
  staff,
  ownManager,
  lines,
  makeClubCustomer,
  makeJob,
  jobRow,
  auditFor,
  giveLots,
  giveVoucher,
  goldPolishAndCoating,
  lockedRace,
} = billingWorld(pg, t);

const PIN = "111111";
beforeAll(async () => {
  const pinHash = await hashPassword(PIN);
  for (const who of [staff.manager, staff.owner, staff.otherManager, ownManager]) {
    await pg.db.update(s.login).set({ pinHash }).where(eq(s.login.id, who.id));
  }
});

type Cookie = { cookie?: string | undefined };
type Site = "club" | "admin";
type Json = Record<string, unknown>;
const json = async <T = Json>(res: Response) => (await res.json()) as T;

const club = {
  bill: (id: string, who: Cookie, query = "") =>
    t.get("club", `/api/club/jobs/${id}/bill${query && `?${query}`}`, { cookie: who.cookie }),
  checkout: (id: string, body: unknown, who: Cookie, site: Site = "club") =>
    t.post(site, `/api/club/jobs/${id}/checkout`, { cookie: who.cookie, body }),
  page: (id: string, who: Cookie, site: Site = "club") =>
    t.get(site, `/api/club/checkouts/${id}`, { cookie: who.cookie }),
  simulate: (id: string, body: unknown, who: Cookie, site: Site = "club") =>
    t.post(site, `/api/club/checkouts/${id}/simulate`, { cookie: who.cookie, body }),
};
const admin = {
  bill: (id: string, who: Cookie = staff.desk, site: Site = "admin", query = "") =>
    t.get(site, `/api/admin/jobs/${id}/bill${query && `?${query}`}`, { cookie: who.cookie }),
  counter: (id: string, body: unknown, who: Cookie = staff.desk, site: Site = "admin") =>
    t.post(site, `/api/admin/jobs/${id}/counter-checkout`, { cookie: who.cookie, body }),
  scan: (id: string, body: unknown, who: Cookie = staff.desk, site: Site = "admin") =>
    t.post(site, `/api/admin/jobs/${id}/voucher-scan`, { cookie: who.cookie, body }),
  void: (id: string, body: unknown, who: Cookie = staff.desk, site: Site = "admin") =>
    t.post(site, `/api/admin/payments/${id}/void`, { cookie: who.cookie, body }),
  collect: (id: string, who: Cookie = staff.desk, site: Site = "admin") =>
    t.post(site, `/api/admin/jobs/${id}/collect`, { cookie: who.cookie }),
};

const success = { method: "duitnow_qr", outcome: "success" };
const failure = { method: "card", outcome: "failure" };

const checkoutRow = async (id: string) =>
  (await pg.db.select().from(s.onlineCheckout).where(eq(s.onlineCheckout.id, id)))[0]!;
const holdRow = async (id: string) => (await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.id, id)))[0]!;
const balanceOf = async (customerId: string) =>
  (await pg.db.select().from(s.customer).where(eq(s.customer.id, customerId)))[0]!.pointsBalance;
const lotRow = async (id: string) => (await pg.db.select().from(s.pointsLot).where(eq(s.pointsLot.id, id)))[0]!;
const spends = (customerId: string) =>
  pg.db
    .select()
    .from(s.pointsMovement)
    .where(and(eq(s.pointsMovement.customerId, customerId), eq(s.pointsMovement.type, "spend")));
const movementLots = async (movementId: string) =>
  (await pg.db.select().from(s.pointsMovementLot).where(eq(s.pointsMovementLot.movementId, movementId)))
    .map(({ lotId, points }) => ({ lotId, points }))
    .sort((a, b) => a.lotId.localeCompare(b.lotId));
const balancePayments = (jobId: string) =>
  pg.db
    .select()
    .from(s.payment)
    .where(and(eq(s.payment.jobId, jobId), eq(s.payment.kind, "balance")));
const voucherRow = async (id: string) => (await pg.db.select().from(s.voucher).where(eq(s.voucher.id, id)))[0]!;
const amountDue = async (jobId: string) => {
  const res = await admin.bill(jobId, staff.manager);
  expect(res.status).toBe(200);
  return (await json<{ bill: { amountDueSen: number } }>(res)).bill.amountDueSen;
};

// a Voucher whose QR token the counter can scan
async function scannable(customerId: string, valueSen = 2000) {
  const token = `voucher-qr-${uuid()}`;
  const row = await giveVoucher(customerId, { covers: { valueSen }, tokenHash: sha256(token) });
  return { token, row };
}

async function startOnline(job: { id: string }, m: ClubCustomer, body: unknown = { points: 2000 }) {
  const res = await club.checkout(job.id, body, m);
  expect(res.status).toBe(201);
  const started = await json<{ id: string; amountSen: number }>(res);
  return { ...started, row: await checkoutRow(started.id) };
}

// pays what's left at the counter in one DuitNow QR payment
async function payAtCounter(jobId: string, who: Cookie = staff.desk) {
  const due = await amountDue(jobId);
  const res = await admin.counter(jobId, { points: 0, payments: [{ method: "duitnow_qr", amountSen: due }] }, who);
  expect(res.status).toBe(201);
  return (await json<{ payments: { id: string }[] }>(res)).payments;
}

describe("the bill with a Voucher and Points picked", () => {
  const refused = async (res: Response, status: number, slug: string) => {
    expect(res.status, slug).toBe(status);
    expect(await problemType(res)).toBe(`/problems/${slug}`);
  };

  it("works out what's due for the Member's choice by the paying rules, spending nothing", async () => {
    const { m, job } = await goldPolishAndCoating();
    expect(await json(await club.bill(job.id, m))).toMatchObject({
      afterDiscountSen: 99750,
      amountDueSen: 89750,
      chosen: { voucher: null, points: 0, pointsValueSen: 0, amountDueSen: 89750 },
    });
    expect(await json(await club.bill(job.id, m, "points=2000"))).toMatchObject({
      afterDiscountSen: 99750,
      amountDueSen: 89750,
      chosen: { voucher: null, points: 2000, pointsValueSen: 10000, amountDueSen: 79750 },
    });
    const { row } = await scannable(m.customerId);
    expect(await json(await club.bill(job.id, m, `points=2000&voucherId=${row.id}`))).toMatchObject({
      chosen: { voucher: { id: row.id, valueSen: 2000 }, points: 2000, amountDueSen: 77750 },
    });
    expect(await balanceOf(m.customerId)).toBe(3460);
    expect(await voucherRow(row.id)).toMatchObject({ status: "active" });

    await refused(await club.bill(job.id, m, "points=90"), 422, "points-steps");
    await refused(await club.bill(job.id, m, "points=3480"), 422, "not-enough-points");
    const stranger = await makeClubCustomer();
    const theirs = await scannable(stranger.customerId);
    await refused(await club.bill(job.id, m, `voucherId=${theirs.row.id}`), 422, "voucher-not-usable");
    for (const q of ["points=abc", "points=-20", "points=1.5", "voucherId=nope", "discount=5"]) {
      expect((await club.bill(job.id, m, q)).status, q).toBe(400);
    }
    expect((await club.bill(job.id, stranger, "points=2000")).status).toBe(404);
  });

  it("gives the counter what's left once the payments typed so far come off", async () => {
    const { m, job } = await goldPolishAndCoating();
    const res = await admin.bill(job.id, staff.desk, "admin", "points=2000&paying=50000&paying=20000");
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      bill: { afterDiscountSen: 99750, chosen: { points: 2000, amountDueSen: 79750 } },
      leftToPaySen: 9750,
    });
    expect(await json(await admin.bill(job.id))).toMatchObject({ leftToPaySen: 89750 });
    expect(await json(await admin.bill(job.id, staff.desk, "admin", "paying=89750&paying=1000"))).toMatchObject({
      leftToPaySen: -1000,
    });

    await pg.db.update(s.customer).set({ pointsBalance: -50 }).where(eq(s.customer.id, m.customerId));
    await refused(await admin.bill(job.id, staff.desk, "admin", "points=200"), 422, "points-debt");
    for (const q of ["paying=0", "paying=abc", Array.from({ length: 6 }, () => "paying=100").join("&")]) {
      expect((await admin.bill(job.id, staff.desk, "admin", q)).status, q).toBe(400);
    }
    expect((await admin.bill(job.id, staff.detailer, "admin", "points=0")).status).toBe(403);
  });
});

describe("paying online", () => {
  it("spends the held Points, records RM797.50 paid online, and the car can be Collected", async () => {
    const { m, job, soonest, later } = await goldPolishAndCoating();
    expect(await json(await club.bill(job.id, m))).toMatchObject({ afterDiscountSen: 99750, amountDueSen: 89750 });
    const started = await startOnline(job, m);
    expect(started.amountSen).toBe(79750);

    const page = await club.page(started.id, m);
    expect(page.status).toBe(200);
    expect(await json(page)).toMatchObject({
      id: started.id,
      purpose: "job_balance",
      amountSen: 79750,
      status: "open",
      secondsLeft: 900,
      booking: null,
      job: { id: job.id, code: job.code, step: "ready" },
      quotationRequestId: null,
    });

    const paid = await club.simulate(started.id, success, m);
    expect(paid.status).toBe(200);
    expect(await json(paid)).toMatchObject({
      outcome: "succeeded",
      checkout: { status: "succeeded", job: { id: job.id } },
    });

    expect((await checkoutRow(started.id)).status).toBe("succeeded");
    expect((await holdRow(started.row.pointsHoldId!)).status).toBe("spent");
    expect(await lotRow(soonest)).toMatchObject({ remaining: 0, status: "closed" });
    expect(await lotRow(later)).toMatchObject({ remaining: 1460, status: "available" });
    expect(await balanceOf(m.customerId)).toBe(1460);

    const [spend, ...more] = await spends(m.customerId);
    expect(more).toEqual([]);
    expect(spend).toMatchObject({
      category: "detailing_checkout",
      points: -2000,
      balanceAfter: 1460,
      companyId: ids.detailing,
      branchId: ids.branch,
      linkedType: "job",
      linkedId: job.id,
      at: NOW,
    });
    expect(await movementLots(spend!.id)).toEqual(
      [
        { lotId: soonest, points: -1000 },
        { lotId: later, points: -1000 },
      ].sort((a, b) => a.lotId.localeCompare(b.lotId)),
    );

    const [payment, ...others] = await balancePayments(job.id);
    expect(others).toEqual([]);
    expect(payment).toMatchObject({
      companyId: ids.detailing,
      branchId: ids.branch,
      channel: "online",
      method: "duitnow_qr",
      amountSen: 79750,
      status: "succeeded",
      recordedByLoginId: null,
      sourceKey: started.id,
    });
    expect(await auditFor(spend!.id, "points.spend")).toHaveLength(1);
    expect(await auditFor(payment!.id, "payment.create")).toEqual([
      expect.objectContaining({ after: expect.objectContaining({ channel: "online", amountSen: 79750 }) }),
    ]);

    // RM100 Deposit + 2,000 Points (RM100) + RM797.50 online = RM997.50
    const res = await admin.bill(job.id, staff.desk);
    expect(await json(res)).toMatchObject({
      bill: {
        pointsSpent: 2000,
        pointsSpentValueSen: 10000,
        depositPaidSen: 10000,
        balancePaidSen: 79750,
        amountDueSen: 0,
        maxPoints: 0,
      },
    });

    // a repeat gets the first result and pays nothing twice
    const again = await club.simulate(started.id, failure, m);
    expect(again.status).toBe(200);
    expect(await json(again)).toMatchObject({ outcome: "succeeded" });
    expect(await balancePayments(job.id)).toHaveLength(1);

    const collected = await admin.collect(job.id);
    expect(collected.status).toBe(200);
    expect(await json(collected)).toMatchObject({ id: job.id, step: "collected" });
    expect(await jobRow(job.id)).toMatchObject({ step: "collected", collectedAt: NOW });
    expect(await auditFor(job.id, "job.collect")).toEqual([
      expect.objectContaining({ actor_login_id: staff.desk.id, after: expect.objectContaining({ step: "collected" }) }),
    ]);
    const timeline = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(timeline.map(({ kind, data }) => ({ kind, data }))).toEqual([{ kind: "step", data: { step: "collected" } }]);
  });

  it("uses the chosen Voucher once the payment goes through", async () => {
    const { m, job } = await goldPolishAndCoating();
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const started = await startOnline(job, m, { points: 2000, voucherId: voucher.id });
    expect(started.amountSen).toBe(77750);
    expect((await voucherRow(voucher.id)).status).toBe("active");

    expect((await club.simulate(started.id, success, m)).status).toBe(200);
    expect(await voucherRow(voucher.id)).toMatchObject({ status: "used", usedOnJobId: job.id, usedValueSen: 2000 });
    expect(await auditFor(voucher.id, "voucher.use")).toEqual([
      expect.objectContaining({ after: { status: "used", jobId: job.id, valueSen: 2000 } }),
    ]);
    expect(await amountDue(job.id)).toBe(0);
    expect((await admin.collect(job.id)).status).toBe(200);
  });

  it("releases the hold when the payment fails, and leaves the Voucher alone", async () => {
    const { m, job } = await goldPolishAndCoating();
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const started = await startOnline(job, m, { points: 2000, voucherId: voucher.id });

    const res = await club.simulate(started.id, failure, m);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ outcome: "failed", checkout: { status: "failed" } });
    expect((await holdRow(started.row.pointsHoldId!)).status).toBe("released");
    expect((await voucherRow(voucher.id)).status).toBe("active");
    expect(await balanceOf(m.customerId)).toBe(3460);
    expect(await spends(m.customerId)).toEqual([]);
    expect(await balancePayments(job.id)).toEqual([]);
    expect(await json(await club.bill(job.id, m))).toMatchObject({ spendablePoints: 3460, amountDueSen: 89750 });

    // trying again starts a new checkout with the same Points and Voucher
    const retry = await startOnline(job, m, { points: 2000, voucherId: voucher.id });
    expect((await club.simulate(retry.id, success, m)).status).toBe(200);
    expect(await amountDue(job.id)).toBe(0);
  });

  it("refuses a Voucher that stopped being usable while the page was open", async () => {
    const { m, job } = await goldPolishAndCoating();
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const started = await startOnline(job, m, { points: 2000, voucherId: voucher.id });
    await pg.db.update(s.voucher).set({ status: "cancelled" }).where(eq(s.voucher.id, voucher.id));

    const res = await club.simulate(started.id, success, m);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/voucher-not-usable");
    expect((await checkoutRow(started.id)).status).toBe("open");
    expect((await holdRow(started.row.pointsHoldId!)).status).toBe("held");
    expect(await spends(m.customerId)).toEqual([]);
    expect(await balancePayments(job.id)).toEqual([]);
  });

  it("ends the checkout and gives the Points back when a held Lot was frozen before paying", async () => {
    const { m, job, soonest, later } = await goldPolishAndCoating();
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const started = await startOnline(job, m, { points: 2000, voucherId: voucher.id });
    await pg.db.update(s.pointsLot).set({ status: "frozen" }).where(eq(s.pointsLot.id, soonest));

    const res = await club.simulate(started.id, success, m);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/not-enough-points");
    expect((await checkoutRow(started.id)).status).toBe("expired");
    expect((await holdRow(started.row.pointsHoldId!)).status).toBe("released");
    expect(await lotRow(soonest)).toMatchObject({ remaining: 1000, status: "frozen" });
    expect(await lotRow(later)).toMatchObject({ remaining: 2460, status: "available" });
    expect(await balanceOf(m.customerId)).toBe(3460);
    expect(await spends(m.customerId)).toEqual([]);
    expect(await balancePayments(job.id)).toEqual([]);
    expect(await voucherRow(voucher.id)).toMatchObject({ status: "active", usedOnJobId: null, usedValueSen: null });
    expect(await json(await club.bill(job.id, m))).toMatchObject({ spendablePoints: 2460, amountDueSen: 89750 });
  });

  it("keeps the Tier discount from the checkout on, even if the Tier goes up before paying", async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job, m);
    expect((await jobRow(job.id)).tierDiscountPct).toBe(5);
    await pg.db.update(s.customer).set({ tier: "platinum" }).where(eq(s.customer.id, m.customerId));
    expect(await json(await club.bill(job.id, m))).toMatchObject({
      tier: "platinum",
      tierDiscountPct: 5,
      afterDiscountSen: 99750,
    });

    expect((await club.simulate(started.id, success, m)).status).toBe(200);
    expect(await json(await admin.bill(job.id))).toMatchObject({
      bill: { tierDiscountPct: 5, afterDiscountSen: 99750, balancePaidSen: 79750, amountDueSen: 0 },
    });
    expect((await admin.collect(job.id)).status).toBe(200);
  });

  it("uses the Customer's Tier as it is now until paying starts", async () => {
    const { m, job } = await goldPolishAndCoating();
    await pg.db.update(s.customer).set({ tier: "platinum" }).where(eq(s.customer.id, m.customerId));
    // RM1,050 less 10% is RM945, less the RM100 Deposit
    expect(await json(await club.bill(job.id, m))).toMatchObject({
      tierDiscountPct: 10,
      afterDiscountSen: 94500,
      amountDueSen: 84500,
    });
    expect((await jobRow(job.id)).tierDiscountPct).toBeNull();
  });

  it("pays once when two payments of one checkout race", { timeout: 20_000 }, async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job, m);
    const results = await lockedRace(
      m.customerId,
      [() => club.simulate(started.id, success, m), () => club.simulate(started.id, success, m)],
      "customer",
    );
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    for (const res of results) expect(await json(res)).toMatchObject({ outcome: "succeeded" });
    expect(await balancePayments(job.id)).toHaveLength(1);
    expect(await spends(m.customerId)).toHaveLength(1);
    expect(await balanceOf(m.customerId)).toBe(1460);
  });

  it("spends Points and a Voucher that cover everything at once, with no payment page", async () => {
    const m = await makeClubCustomer();
    const [lot] = await giveLots(m.customerId, [{ points: 2000, expires: "2028-01-01" }]);
    const job = await makeJob({ customerId: m.customerId, step: "ready", work: [lines.custom(12000)], depositSen: 0 });
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });

    const res = await club.checkout(job.id, { points: 2000, voucherId: voucher.id }, m);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      jobId: job.id,
      fullyCovered: true,
      points: 2000,
      pointsValueSen: 10000,
      voucher: { id: voucher.id, valueSen: 2000 },
    });
    expect(await pg.db.select().from(s.onlineCheckout).where(eq(s.onlineCheckout.jobId, job.id))).toEqual([]);
    expect(await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.customerId, m.customerId))).toEqual([]);
    expect(await voucherRow(voucher.id)).toMatchObject({ status: "used", usedOnJobId: job.id, usedValueSen: 2000 });
    expect(await lotRow(lot!)).toMatchObject({ remaining: 0, status: "closed" });
    expect(await balanceOf(m.customerId)).toBe(0);
    expect(await balancePayments(job.id)).toEqual([]);
    expect(await amountDue(job.id)).toBe(0);
    expect(await auditFor(job.id, "checkout.start")).toEqual([
      expect.objectContaining({
        after: expect.objectContaining({ amountSen: 0, points: 2000, voucherId: voucher.id, fullyCovered: true }),
      }),
    ]);

    const nothing = await club.checkout(job.id, { points: 0 }, m);
    expect(nothing.status).toBe(409);
    expect(await problemType(nothing)).toBe("/problems/nothing-due");
    expect((await admin.collect(job.id)).status).toBe(200);
  });

  it("treats someone else's checkout like a missing one, and refuses staff and the admin site", async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job, m);
    const other = await makeClubCustomer();
    for (const res of [
      await club.page(started.id, other),
      await club.simulate(started.id, success, other),
      await club.page(uuid(), m),
      await club.simulate(uuid(), success, m),
    ]) {
      expect(res.status).toBe(404);
      expect(await problemType(res)).toBe("/problems/not-found");
    }
    expect((await club.simulate(started.id, success, m, "admin")).status).toBe(403);
    expect((await club.simulate(started.id, success, staff.manager, "admin")).status).toBe(403);
    expect((await club.simulate(started.id, success, staff.owner)).status).toBe(401);
    expect((await club.simulate(started.id, success, {})).status).toBe(401);
    expect((await club.page(started.id, staff.owner)).status).toBe(401);
    expect((await checkoutRow(started.id)).status).toBe("open");
  });

  it("rejects invalid input against the contract", async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job, m);
    for (const res of [
      await club.simulate(started.id, { method: "debit_card", outcome: "success" }, m),
      await club.simulate(started.id, { method: "fpx" }, m),
      await club.simulate(started.id, { ...success, amountSen: 1 }, m),
      await club.simulate("nope", success, m),
      await club.page("nope", m),
    ]) {
      expect(res.status).toBe(400);
    }
    expect((await checkoutRow(started.id)).status).toBe("open");
  });
});

describe("paying at the counter", () => {
  it("takes Points soonest expiry first, a scanned Voucher and a split payment that add up exactly", async () => {
    const { m, job, soonest, later } = await goldPolishAndCoating();
    const { token, row: voucher } = await scannable(m.customerId);
    const res = await admin.counter(job.id, {
      voucherToken: token,
      points: 2000,
      payments: [
        { method: "duitnow_qr", amountSen: 50000 },
        { method: "credit_card", amountSen: 27750 },
      ],
    });
    expect(res.status).toBe(201);
    const body = await json<{ payments: { id: string }[] }>(res);
    expect(body).toMatchObject({
      jobId: job.id,
      points: 2000,
      pointsValueSen: 10000,
      voucher: { id: voucher.id, valueSen: 2000 },
      payments: [
        { kind: "balance", channel: "counter", method: "duitnow_qr", amountSen: 50000, status: "succeeded" },
        { kind: "balance", channel: "counter", method: "credit_card", amountSen: 27750, status: "succeeded" },
      ],
    });

    expect(body).not.toHaveProperty("amountDueSen");

    const payments = await balancePayments(job.id);
    expect(payments.map((p) => [p.method, p.amountSen, p.recordedByLoginId, p.branchId]).sort()).toEqual(
      [
        ["credit_card", 27750, staff.desk.id, ids.branch],
        ["duitnow_qr", 50000, staff.desk.id, ids.branch],
      ].sort(),
    );
    expect(await lotRow(soonest)).toMatchObject({ remaining: 0, status: "closed" });
    expect(await lotRow(later)).toMatchObject({ remaining: 1460 });
    const [spend] = await spends(m.customerId);
    expect(spend).toMatchObject({ points: -2000, balanceAfter: 1460, actorLoginId: staff.desk.id, linkedId: job.id });
    expect(await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.customerId, m.customerId))).toEqual([]);
    expect(await voucherRow(voucher.id)).toMatchObject({ status: "used", usedOnJobId: job.id, usedValueSen: 2000 });
    expect(await auditFor(spend!.id, "points.spend")).toEqual([
      expect.objectContaining({ actor_login_id: staff.desk.id }),
    ]);
    expect(await auditFor(voucher.id, "voucher.use")).toHaveLength(1);
    for (const p of body.payments) expect(await auditFor(p.id, "payment.create")).toHaveLength(1);
    expect(await amountDue(job.id)).toBe(0);
    expect((await admin.collect(job.id)).status).toBe(200);
  });

  it("lists the Deposit and the payments with the bill", async () => {
    const { job } = await goldPolishAndCoating();
    await payAtCounter(job.id);
    const res = await admin.bill(job.id);
    expect(res.status).toBe(200);
    const body = await json<{ bill: Json; payments: Json[] }>(res);
    expect(body.bill).toMatchObject({ jobId: job.id, afterDiscountSen: 99750, amountDueSen: 0 });
    expect(body.payments).toEqual([
      expect.objectContaining({ kind: "deposit", channel: "online", amountSen: 10000, voidReason: null }),
      expect.objectContaining({ kind: "balance", channel: "counter", amountSen: 89750 }),
    ]);
  });

  it("turns a scanned Voucher QR into what it takes off this bill, before anything is paid", async () => {
    const { m, job } = await goldPolishAndCoating();
    const { token, row } = await scannable(m.customerId);
    const res = await admin.scan(job.id, { voucherToken: token });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: row.id, kind: "reward", valueSen: 2000, maxPoints: 3460 });
    expect(await voucherRow(row.id)).toMatchObject({ status: "active" });

    const refused = async (res: Response, slug: string) => {
      expect(res.status, slug).toBe(422);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    };
    await refused(await admin.scan(job.id, { voucherToken: "voucher-qr-nobody-has-this" }), "voucher-not-usable");
    const stranger = await makeClubCustomer();
    const theirs = await scannable(stranger.customerId);
    await refused(await admin.scan(job.id, { voucherToken: theirs.token }), "voucher-not-usable");
    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, status: "used", usedOnJobId: job.id });
    await refused(await admin.scan(job.id, { voucherToken: token }), "voucher-already-used");

    for (const who of [staff.detailer, staff.sales, staff.otherManager]) {
      expect((await admin.scan(job.id, { voucherToken: token }, who)).status).toBe(403);
    }
    expect((await admin.scan(job.id, { voucherToken: token }, m, "club")).status).toBe(403);
    expect((await admin.scan(job.id, { voucherToken: "" })).status).toBe(400);
    expect((await admin.scan((await makeJob({ step: "qc" })).id, { voucherToken: token })).status).toBe(409);
  });

  it("refuses payments that don't add up to what's due", async () => {
    const { m, job } = await goldPolishAndCoating();
    for (const payments of [
      [],
      [{ method: "duitnow_qr", amountSen: 89749 }],
      [{ method: "debit_card", amountSen: 89751 }],
      [
        { method: "duitnow_qr", amountSen: 79750 },
        { method: "credit_card", amountSen: 10000 },
      ],
    ]) {
      const res = await admin.counter(job.id, { points: 2000, payments });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/payments-mismatch");
    }
    expect(await balancePayments(job.id)).toEqual([]);
    expect(await spends(m.customerId)).toEqual([]);
  });

  it("follows the same Points and Voucher rules as online", async () => {
    const { m, job } = await goldPolishAndCoating();
    const pay = (points: number, amountSen: number, voucherToken?: string) =>
      admin.counter(job.id, {
        points,
        payments: [{ method: "duitnow_qr", amountSen }],
        ...(voucherToken ? { voucherToken } : {}),
      });
    const refused = async (res: Response, slug: string) => {
      expect(res.status, slug).toBe(422);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    };
    await refused(await pay(90, 89300), "points-steps");
    await refused(await pay(110, 89200), "points-steps");
    await refused(await pay(3480, 72350), "not-enough-points");
    await refused(await pay(0, 89750, "voucher-qr-nobody-has-this"), "voucher-not-usable");
    const stranger = await makeClubCustomer();
    await refused(await pay(0, 87750, (await scannable(stranger.customerId)).token), "voucher-not-usable");

    await pg.db.update(s.customer).set({ pointsBalance: -50 }).where(eq(s.customer.id, m.customerId));
    await refused(await pay(200, 88750), "points-debt");
    await pg.db.update(s.customer).set({ pointsBalance: 3460 }).where(eq(s.customer.id, m.customerId));

    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, status: "used", usedOnJobId: job.id });
    await refused(await pay(0, 87750, (await scannable(m.customerId)).token), "voucher-already-used");
    expect(await balancePayments(job.id)).toEqual([]);
  });

  it("ends an open online checkout first, so its held Points can be spent here", async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job, m, { points: 3460 });
    const res = await admin.counter(job.id, { points: 3460, payments: [{ method: "debit_card", amountSen: 72450 }] });
    expect(res.status).toBe(201);
    expect((await checkoutRow(started.id)).status).toBe("expired");
    expect((await holdRow(started.row.pointsHoldId!)).status).toBe("released");
    expect(await balanceOf(m.customerId)).toBe(0);
    const late = await club.simulate(started.id, success, m);
    expect(late.status).toBe(409);
    expect(await problemType(late)).toBe("/problems/checkout-expired");
  });

  it("pays once when two counter checkouts race", { timeout: 20_000 }, async () => {
    const { m, job } = await goldPolishAndCoating();
    const body = { points: 0, payments: [{ method: "duitnow_qr", amountSen: 89750 }] };
    const results = await lockedRace(
      m.customerId,
      [() => admin.counter(job.id, body), () => admin.counter(job.id, body, staff.manager)],
      "customer",
    );
    expect(results.map((r) => r.status)).toEqual([201, 409]);
    expect(await problemType(results[1]!)).toBe("/problems/nothing-due");
    expect(await balancePayments(job.id)).toHaveLength(1);
  });

  it("pays once when the counter races the online payment page", { timeout: 20_000 }, async () => {
    const atCounter = { points: 0, payments: [{ method: "duitnow_qr", amountSen: 89750 }] };

    // the page gets there first, so the counter finds nothing left to pay
    const first = await goldPolishAndCoating();
    const online = await startOnline(first.job, first.m);
    const pageFirst = await lockedRace(
      first.m.customerId,
      [() => club.simulate(online.id, success, first.m), () => admin.counter(first.job.id, atCounter)],
      "customer",
    );
    expect(pageFirst.map((r) => r.status)).toEqual([200, 409]);
    expect(await problemType(pageFirst[1]!)).toBe("/problems/nothing-due");
    expect((await balancePayments(first.job.id)).map((p) => p.channel)).toEqual(["online"]);
    expect(await spends(first.m.customerId)).toHaveLength(1);

    // the counter gets there first, so the page's checkout has ended and its Points are back
    const second = await goldPolishAndCoating();
    const late = await startOnline(second.job, second.m);
    const counterFirst = await lockedRace(
      second.m.customerId,
      [() => admin.counter(second.job.id, atCounter), () => club.simulate(late.id, success, second.m)],
      "customer",
    );
    expect(counterFirst.map((r) => r.status)).toEqual([201, 409]);
    expect(await problemType(counterFirst[1]!)).toBe("/problems/checkout-expired");
    expect((await balancePayments(second.job.id)).map((p) => p.channel)).toEqual(["counter"]);
    expect((await holdRow(late.row.pointsHoldId!)).status).toBe("released");
    expect(await spends(second.m.customerId)).toEqual([]);
    expect(await balanceOf(second.m.customerId)).toBe(3460);
  });

  it("keeps the Tier discount it was paid at, so the car can still be Collected", async () => {
    const { m, job } = await goldPolishAndCoating();
    await payAtCounter(job.id);
    await pg.db.update(s.customer).set({ tier: "platinum" }).where(eq(s.customer.id, m.customerId));
    expect(await json(await admin.bill(job.id))).toMatchObject({
      bill: { tier: "platinum", tierDiscountPct: 5, afterDiscountSen: 99750, amountDueSen: 0 },
    });
    expect((await admin.collect(job.id)).status).toBe(200);
  });

  it("is refused for a Job that isn't Ready, or already Collected", async () => {
    const body = { points: 0, payments: [{ method: "duitnow_qr", amountSen: 89750 }] };
    for (const [step, slug] of [
      ["qc", "job-not-started"],
      ["collected", "job-closed"],
    ] as const) {
      const job = await makeJob({ step });
      const res = await admin.counter(job.id, body);
      expect(res.status, step).toBe(409);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    }
  });

  it("refuses a Detailer, Sales, another Branch and staff whose own Customer it is", async () => {
    const { m, job } = await goldPolishAndCoating();
    const own = await makeJob({ customerId: ownManager.customerId, step: "ready" });
    const body = { points: 0, payments: [{ method: "duitnow_qr", amountSen: 89750 }] };
    const refused: [string, Cookie, string][] = [
      ["the Detailer", staff.detailer, job.id],
      ["Sales", staff.sales, job.id],
      ["another Branch's Manager", staff.otherManager, job.id],
      ["a Manager whose own Customer it is", ownManager, own.id],
    ];
    for (const [who, actor, id] of refused) {
      for (const res of [await admin.counter(id, body, actor), await admin.bill(id, actor)]) {
        expect(res.status, who).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
    expect((await admin.counter(job.id, body, m, "club")).status).toBe(403);
    expect((await admin.counter(job.id, body, staff.desk, "club")).status).toBe(403);
    expect((await admin.counter(job.id, body, m)).status).toBe(401);
    expect((await admin.counter(job.id, body, {})).status).toBe(401);
    expect((await admin.bill(job.id, {})).status).toBe(401);
    expect((await admin.counter(uuid(), body)).status).toBe(404);
    expect(await balancePayments(job.id)).toEqual([]);
    expect(await balancePayments(own.id)).toEqual([]);

    // the Owner takes payment at any Branch; a Silver Customer pays RM1,050 less the Deposit
    const elsewhere = await makeJob({ step: "ready", branch: ids.otherBranch });
    const silver = { points: 0, payments: [{ method: "credit_card", amountSen: 95000 }] };
    expect((await admin.counter(elsewhere.id, silver, staff.owner)).status).toBe(201);
  });

  it("rejects invalid input against the contract", async () => {
    const { job } = await goldPolishAndCoating();
    const pay = (payments: unknown, extra: Json = {}) => admin.counter(job.id, { points: 0, payments, ...extra });
    for (const res of [
      await pay([{ method: "fpx", amountSen: 89750 }]),
      await pay([{ method: "card", amountSen: 89750 }]),
      await pay([{ method: "cash", amountSen: 89750 }]),
      await pay([{ method: "duitnow_qr", amountSen: 0 }]),
      await pay([{ method: "duitnow_qr", amountSen: -5 }]),
      await pay([{ method: "duitnow_qr", amountSen: 897.5 }]),
      await pay([{ method: "duitnow_qr" }]),
      await pay(Array.from({ length: 6 }, () => ({ method: "duitnow_qr", amountSen: 100 }))),
      await pay([], { points: -20 }),
      await pay([], { voucherToken: "" }),
      await pay([], { discountSen: 100 }),
      await admin.counter(job.id, { payments: [] }),
      await admin.counter("nope", { points: 0, payments: [] }),
    ]) {
      expect(res.status).toBe(400);
    }
    expect((await admin.bill("nope")).status).toBe(400);
    expect(await balancePayments(job.id)).toEqual([]);
  });
});

describe("voiding a payment", () => {
  const voidBody = (approver: Who, pin = PIN, reason = "Keyed the wrong amount") => ({
    approverLoginId: approver.id,
    pin,
    reason,
  });

  async function paidJob() {
    const { m, job } = await goldPolishAndCoating();
    const [paid] = await payAtCounter(job.id);
    return { m, job, paymentId: paid!.id };
  }

  async function managerWithPin() {
    const row = await makeStaff(pg.db, "branch_manager", ids.branch, { pinHash: await hashPassword(PIN) });
    return { id: row.id, cookie: await signInStaff(t, row.email!) };
  }

  it("voids with a manager's PIN, records both people, and the payment can be taken again", async () => {
    const { job, paymentId } = await paidJob();
    const res = await admin.void(paymentId, voidBody(staff.manager));
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: paymentId, status: "voided", voidReason: "Keyed the wrong amount" });

    const [row] = await pg.db.select().from(s.payment).where(eq(s.payment.id, paymentId));
    expect(row).toMatchObject({
      status: "voided",
      voidByLoginId: staff.desk.id,
      voidApproverLoginId: staff.manager.id,
      voidReason: "Keyed the wrong amount",
    });
    const { rows } = await pg.owner.query(
      "SELECT actor_login_id, approver_login_id, reason, before, after FROM audit_log WHERE action = 'payment.void' AND target_id = $1",
      [paymentId],
    );
    expect(rows).toEqual([
      {
        actor_login_id: staff.desk.id,
        approver_login_id: staff.manager.id,
        reason: "Keyed the wrong amount",
        before: { status: "succeeded", method: "duitnow_qr", amountSen: 89750 },
        after: { status: "voided" },
      },
    ]);

    // a voided payment isn't money paid, so the car waits until it's taken again
    expect(await amountDue(job.id)).toBe(89750);
    const blocked = await admin.collect(job.id);
    expect(blocked.status).toBe(409);
    expect(await problemType(blocked)).toBe("/problems/not-fully-paid");
    await payAtCounter(job.id);
    expect((await admin.collect(job.id)).status).toBe(200);

    const repeat = await admin.void(paymentId, voidBody(staff.manager));
    expect(repeat.status).toBe(403);
  });

  it("leaves the Voucher worth what it took off the bill when it was used", async () => {
    const { m, job } = await goldPolishAndCoating();
    const { token, row: voucher } = await scannable(m.customerId);
    const res = await admin.counter(job.id, {
      voucherToken: token,
      points: 0,
      payments: [{ method: "debit_card", amountSen: 87750 }],
    });
    expect(res.status).toBe(201);
    const [paid] = (await json<{ payments: { id: string }[] }>(res)).payments;
    expect(await voucherRow(voucher.id)).toMatchObject({ status: "used", usedValueSen: 2000 });

    expect((await admin.void(paid!.id, voidBody(staff.manager))).status).toBe(200);
    expect(await voucherRow(voucher.id)).toMatchObject({ status: "used", usedOnJobId: job.id, usedValueSen: 2000 });
    expect(await json(await admin.bill(job.id))).toMatchObject({
      bill: { voucherUsed: { id: voucher.id, valueSen: 2000 }, amountDueSen: 87750 },
    });
    await payAtCounter(job.id);
    expect((await admin.collect(job.id)).status).toBe(200);
  });

  it("takes the Owner's PIN at any Branch, and a Manager's own PIN at their own screen", async () => {
    const first = await paidJob();
    expect((await admin.void(first.paymentId, voidBody(staff.owner))).status).toBe(200);
    const second = await paidJob();
    expect((await admin.void(second.paymentId, voidBody(staff.manager), staff.manager)).status).toBe(200);
  });

  it("refuses an approver who isn't a manager of this Branch, or whose own Customer it is", async () => {
    const { paymentId } = await paidJob();
    for (const approver of [staff.otherManager, staff.desk, staff.detailer, { id: uuid(), cookie: "" }]) {
      const res = await admin.void(paymentId, voidBody(approver));
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/approver-not-allowed");
    }
    const own = await makeJob({ customerId: ownManager.customerId, step: "ready" });
    const [ownPaid] = await payAtCounter(own.id);
    const res = await admin.void(ownPaid!.id, voidBody(ownManager));
    expect(res.status).toBe(403);
    expect(await problemType(res)).toBe("/problems/approver-not-allowed");
    const [row] = await pg.db.select().from(s.payment).where(eq(s.payment.id, paymentId));
    expect(row!.status).toBe("succeeded");
  });

  it("locks the PIN after 5 wrong tries", async () => {
    const { paymentId } = await paidJob();
    const manager = await managerWithPin();
    for (let left = 4; left >= 1; left--) {
      const res = await admin.void(paymentId, voidBody(manager, "000000"));
      expect(res.status).toBe(403);
      expect(await json(res)).toMatchObject({ type: "/problems/wrong-pin", attemptsLeft: left });
    }
    for (const pin of ["000000", PIN]) {
      const res = await admin.void(paymentId, voidBody(manager, pin));
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/pin-locked");
    }
    const [row] = await pg.db.select().from(s.payment).where(eq(s.payment.id, paymentId));
    expect(row!.status).toBe("succeeded");
    // another manager's PIN still works
    expect((await admin.void(paymentId, voidBody(staff.manager))).status).toBe(200);
  });

  it("is refused once the Job is Collected", async () => {
    const { job, paymentId } = await paidJob();
    expect((await admin.collect(job.id)).status).toBe(200);
    const res = await admin.void(paymentId, voidBody(staff.manager));
    expect(res.status).toBe(403);
    expect(await problemType(res)).toBe("/problems/job-collected");
    const [row] = await pg.db.select().from(s.payment).where(eq(s.payment.id, paymentId));
    expect(row!.status).toBe("succeeded");
  });

  it("voids only a Job's balance payment that still stands", async () => {
    const { job, paymentId } = await paidJob();
    const [deposit] = await pg.db.select().from(s.payment).where(eq(s.payment.bookingId, job.bookingId!));
    const res = await admin.void(deposit!.id, voidBody(staff.manager));
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/payment-not-voidable");
    expect((await admin.void(paymentId, voidBody(staff.manager))).status).toBe(200);
    const again = await admin.void(paymentId, voidBody(staff.manager), staff.manager);
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/payment-not-voidable");
  });

  it("refuses a Detailer, Sales, another Branch and staff whose own Customer it is", async () => {
    const { m, paymentId } = await paidJob();
    const own = await makeJob({ customerId: ownManager.customerId, step: "ready" });
    const [ownPaid] = await payAtCounter(own.id, staff.manager);
    const refused: [string, Cookie, string][] = [
      ["the Detailer", staff.detailer, paymentId],
      ["Sales", staff.sales, paymentId],
      ["another Branch's Manager", staff.otherManager, paymentId],
      ["a Manager whose own Customer it is", ownManager, ownPaid!.id],
    ];
    for (const [who, actor, id] of refused) {
      const res = await admin.void(id, voidBody(staff.owner), actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await admin.void(paymentId, voidBody(staff.manager), m, "club")).status).toBe(403);
    expect((await admin.void(paymentId, voidBody(staff.manager), staff.desk, "club")).status).toBe(403);
    expect((await admin.void(paymentId, voidBody(staff.manager), m)).status).toBe(401);
    expect((await admin.void(paymentId, voidBody(staff.manager), {})).status).toBe(401);
    expect((await admin.void(uuid(), voidBody(staff.manager))).status).toBe(404);
    for (const id of [paymentId, ownPaid!.id]) {
      const [row] = await pg.db.select().from(s.payment).where(eq(s.payment.id, id));
      expect(row!.status).toBe("succeeded");
    }
  });

  it("rejects invalid input against the contract", async () => {
    const { paymentId } = await paidJob();
    for (const body of [
      {},
      { ...voidBody(staff.manager), pin: "12345" },
      { ...voidBody(staff.manager), pin: "12345a" },
      { ...voidBody(staff.manager), reason: "   " },
      { ...voidBody(staff.manager), reason: "x".repeat(501) },
      { ...voidBody(staff.manager), approverLoginId: "manager" },
      { ...voidBody(staff.manager), amountSen: 0 },
    ]) {
      expect((await admin.void(paymentId, body)).status).toBe(400);
    }
    expect((await admin.void("nope", voidBody(staff.manager))).status).toBe(400);
  });
});

describe("collecting", () => {
  it("is refused until the bill is paid exactly", async () => {
    const { m, job } = await goldPolishAndCoating();
    const res = await admin.collect(job.id);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/not-fully-paid");
    // a hold isn't a payment
    await startOnline(job, m);
    expect((await admin.collect(job.id)).status).toBe(409);
    expect((await jobRow(job.id)).step).toBe("ready");
    expect(await auditFor(job.id, "job.collect")).toEqual([]);
  });

  it("gives a 5-year Warranty for each PPF or window film line", async () => {
    const m = await makeClubCustomer();
    const vehicle = await makeVehicle(pg.db, m.customerId, { plate: "WPP 1234" });
    const [request] = await pg.db
      .insert(s.quotationRequest)
      .values({
        branchId: ids.branch,
        customerId: m.customerId,
        vehicleId: vehicle.id,
        coverage: "Full front",
        status: "closed",
      })
      .returning();
    const [quotation] = await pg.db
      .insert(s.quotation)
      .values({
        requestId: request!.id,
        revision: 1,
        issuedByLoginId: staff.manager.id,
        totalSen: 299900,
        daysNeeded: 2,
        expiresAt: new Date("2026-12-20T00:00:00Z"),
        status: "accepted",
      })
      .returning();
    const [quoted] = await pg.db
      .insert(s.quotationLine)
      .values({
        quotationId: quotation!.id,
        description: { en: "SunTek Full PPF" },
        serviceId: SERVICE.ppf,
        priceSen: 299900,
      })
      .returning();
    const job = await makeJob({
      customerId: m.customerId,
      step: "ready",
      depositSen: 0,
      work: [
        lines.quoted(299900, quoted!.id),
        { serviceId: SERVICE.ppf, priceSen: 39900, tierDiscountable: false },
        lines.polish(),
      ],
    });
    await payAtCounter(job.id);

    expect((await admin.collect(job.id, staff.manager)).status).toBe(200);
    const warranties = await pg.db.select().from(s.warranty).where(eq(s.warranty.jobId, job.id));
    expect(
      warranties.map(({ vehicleId, product, coverage, startsOn, endsOn }) => ({
        vehicleId,
        product,
        coverage,
        startsOn,
        endsOn,
      })),
    ).toEqual(
      expect.arrayContaining([
        {
          vehicleId: job.vehicleId,
          product: "SunTek Full PPF",
          coverage: "Full front",
          startsOn: "2026-12-12",
          endsOn: "2031-12-12",
        },
        {
          vehicleId: job.vehicleId,
          product: "Full Car PPF",
          coverage: "Full Car PPF",
          startsOn: "2026-12-12",
          endsOn: "2031-12-12",
        },
      ]),
    );
    expect(warranties).toHaveLength(2);
  });

  it("collects once when two collections race", { timeout: 20_000 }, async () => {
    const { job } = await goldPolishAndCoating();
    await payAtCounter(job.id);
    const results = await lockedRace(job.id, [() => admin.collect(job.id), () => admin.collect(job.id, staff.manager)]);
    expect(results.map((r) => r.status)).toEqual([200, 409]);
    expect(await problemType(results[1]!)).toBe("/problems/job-changed");
    expect(await auditFor(job.id, "job.collect")).toHaveLength(1);
  });

  it("only collects a Ready Job", async () => {
    for (const [step, slug] of [
      ["in_progress", "job-not-started"],
      ["qc", "job-not-started"],
      ["collected", "job-closed"],
      ["cancelled", "job-closed"],
    ] as const) {
      const job = await makeJob({ step });
      const res = await admin.collect(job.id);
      expect(res.status, step).toBe(409);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    }
  });

  it("refuses a Detailer, Sales, another Branch and staff whose own Customer it is", async () => {
    const { m, job } = await goldPolishAndCoating();
    await payAtCounter(job.id);
    const own = await makeJob({ customerId: ownManager.customerId, step: "ready" });
    await payAtCounter(own.id);
    const refused: [string, Cookie, string][] = [
      ["the Detailer", staff.detailer, job.id],
      ["Sales", staff.sales, job.id],
      ["another Branch's Manager", staff.otherManager, job.id],
      ["a Manager whose own Customer it is", ownManager, own.id],
    ];
    for (const [who, actor, id] of refused) {
      const res = await admin.collect(id, actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await admin.collect(job.id, m, "club")).status).toBe(403);
    expect((await admin.collect(job.id, staff.desk, "club")).status).toBe(403);
    expect((await admin.collect(job.id, m)).status).toBe(401);
    expect((await admin.collect(job.id, {})).status).toBe(401);
    expect((await admin.collect(uuid())).status).toBe(404);
    expect((await admin.collect("nope")).status).toBe(400);
    for (const id of [job.id, own.id]) expect((await jobRow(id)).step).toBe("ready");
  });
});
