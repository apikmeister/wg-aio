import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { RefundRequestView } from "@wg/contract";
import { dueJobs } from "../src/bootstrap.js";
import { createCacheRefresher } from "../src/cache.js";
import { hashPassword } from "../src/auth/password.js";
import { sha256 } from "../src/auth/tokens.js";
import { createDueRunner } from "../src/due/runner.js";
import * as s from "../src/db/schema/index.js";
import { json, makeStaff, overHttp, PASSWORD, signInStaff } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { LISTINGS_TAGS, makeCustomer, makeListing } from "./fixtures.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
const bucket = memoryStorage();
const t = gatedApp(pg, (d) => ({
  cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }),
  runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage })),
}));
const { ids, staff, ownManager, giveLots, giveVoucher, goldPolishAndCoating, lockedRace, makeClubCustomer, makeJob } =
  billingWorld(pg, t);
const { clockTo, pointsOf, tierOf } = overHttp(t);

type Json = Record<string, unknown>;
type Refund = z.infer<typeof RefundRequestView>;

const HAZE = "Coating haze on the bonnet a few days after collection";
const PIN = "111111";

beforeAll(async () => {
  const pinHash = await hashPassword(PIN);
  await pg.db.update(s.login).set({ pinHash }).where(eq(s.login.id, staff.manager.id));
});

const raise = (body: Json, who: Cookie = staff.manager) =>
  t.post("admin", "/api/admin/refund-requests", { cookie: who.cookie, body });

const approve = (id: string, who: Cookie = staff.owner, password = PASSWORD) =>
  t.post("admin", `/api/admin/refund-requests/${id}/approve`, { cookie: who.cookie, body: { password } });

const auditOf = async (customerId: string, action: string) => {
  const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, {
    cookie: staff.owner.cookie,
  });
  expect(res.status).toBe(200);
  return (await json<{ entries: Json[] }>(res)).entries;
};

// Gold, RM997.50 after the discount: RM100 Deposit online, a RM20 Voucher, 2,000 Points, then RM500 + RM277.50 at the counter
async function collectedJob(expiring = { soonest: "2028-01-15", voucher: "2027-03-01" }) {
  const m = await makeClubCustomer("en", "gold");
  const [later, soonest] = await giveLots(m.customerId, [
    { points: 2460, expires: "2028-06-01" },
    { points: 1000, expires: expiring.soonest },
  ]);
  const job = await makeJob({ customerId: m.customerId, step: "ready" });
  const token = `voucher-qr-${job.id}`;
  const voucher = await giveVoucher(m.customerId, {
    covers: { valueSen: 2000 },
    tokenHash: sha256(token),
    expiresAt: new Date(myt(`${expiring.voucher} 12:00`)),
  });
  const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
    cookie: staff.desk.cookie,
    body: {
      voucherToken: token,
      points: 2000,
      payments: [
        { method: "duitnow_qr", amountSen: 50000 },
        { method: "credit_card", amountSen: 27750 },
      ],
    },
  });
  expect(paid.status).toBe(201);
  const collected = await t.post("admin", `/api/admin/jobs/${job.id}/collect`, { cookie: staff.desk.cookie });
  expect(collected.status).toBe(200);
  return { m, job, voucher, soonest: soonest!, later: later! };
}

// the C200 at RM168,800, less 2,000 Points and a RM1,000 car Voucher: RM30,000 down, RM137,700 financed
async function soldCar() {
  const car = await makeListing(pg.db);
  const m = await makeClubCustomer();
  const [soonest, later] = await giveLots(m.customerId, [
    { points: 1000, expires: "2028-01-15" },
    { points: 2460, expires: "2028-06-01" },
  ]);
  const rm1000 = await giveVoucher(m.customerId, { companyId: ids.automotives, covers: { valueSen: 100_000 } });
  const res = await t.post("admin", "/api/admin/showroom/sales", {
    cookie: staff.sales.cookie,
    body: {
      listingId: car.id,
      buyerCustomerId: m.customerId,
      points: 2000,
      voucherId: rm1000.id,
      payments: [
        { method: "bank_transfer", amountSen: 3_000_000, reference: "TT-C200-1" },
        { method: "financing", amountSen: 13_770_000, reference: "LN-C200-2" },
      ],
    },
  });
  expect(res.status).toBe(201);
  const sale = await json<{ id: string; pointsEarned: number; welcomeVoucher: { id: string } }>(res);
  expect(sale.pointsEarned).toBe(1677);
  return { m, car, sale, voucher: rm1000, soonest: soonest!, later: later! };
}

describe("raising a Refund Request on a Job", () => {
  it("lets a Branch Manager ask to refund part of a collected Job, freezing the 1,096 Points it earned", async () => {
    const { m, job } = await collectedJob();
    expect(await pointsOf(m)).toMatchObject({ pendingTotal: 1096, frozen: 0 });

    const res = await raise({ jobId: job.id, amountSen: 30000, reason: HAZE });
    expect(res.status).toBe(201);
    const raised = await json<Refund>(res);
    expect(raised).toMatchObject({
      kind: "job",
      job: { id: job.id, code: job.code },
      carSale: null,
      customer: { id: m.customerId },
      branch: { id: ids.branch },
      amountSen: 30000,
      isFull: false,
      paidSen: 87750,
      refundedSen: 0,
      reason: HAZE,
      status: "open",
      lot: { points: 1096, remaining: 1096, status: "frozen" },
      raisedBy: { id: staff.manager.id },
      decidedBy: null,
      decidedAt: null,
      refunds: [],
      pointsClawedBack: 0,
      pointsReturned: 0,
      canApprove: false,
      canReject: false,
    });
    expect(await pointsOf(m)).toMatchObject({ pendingTotal: 0, pending: [], frozen: 1096 });
    expect(await auditOf(m.customerId, "refund.raise")).toEqual([
      expect.objectContaining({
        actor: expect.objectContaining({ id: staff.manager.id }),
        branch: expect.objectContaining({ id: ids.branch }),
        target: { type: "refund_request", id: raised.id },
        reason: HAZE,
      }),
    ]);
  });

  it("calls it full when it's all the RM877.50 paid, Deposit included, and never more", async () => {
    const { job } = await collectedJob();
    const over = await raise({ jobId: job.id, amountSen: 87751, reason: HAZE });
    expect(over.status).toBe(422);
    expect(await problemType(over)).toBe("/problems/refund-over-paid");
    const res = await raise({ jobId: job.id, amountSen: 87750, reason: HAZE });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ amountSen: 87750, isFull: true, paidSen: 87750 });
  });

  it("allows one open request per Job, and only once the Job is Collected", async () => {
    const { job } = await collectedJob();
    expect((await raise({ jobId: job.id, amountSen: 10000, reason: HAZE })).status).toBe(201);
    const again = await raise({ jobId: job.id, amountSen: 5000, reason: HAZE });
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/refund-open");

    const { job: ready } = await goldPolishAndCoating();
    const early = await raise({ jobId: ready.id, amountSen: 10000, reason: HAZE });
    expect(early.status).toBe(409);
    expect(await problemType(early)).toBe("/problems/not-refundable");
  });

  it("raises once when two requests race", { timeout: 20_000 }, async () => {
    const { m, job } = await collectedJob();
    const ask = () => raise({ jobId: job.id, amountSen: 10000, reason: HAZE });
    const results = await lockedRace(m.customerId, [ask, ask], "customer");
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await pointsOf(m)).toMatchObject({ frozen: 1096, pendingTotal: 0 });
  });
});

describe("raising a Refund Request on a car sale", () => {
  it("lets Sales ask to refund a completed sale, freezing the 1,677 Points it earned", async () => {
    const { m, sale } = await soldCar();
    const res = await raise({ carSaleId: sale.id, amountSen: 16_770_000, reason: "Buyer found a fault" }, staff.sales);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({
      kind: "car_sale",
      job: null,
      carSale: { id: sale.id, car: "2021 Mercedes-Benz C200 Avantgarde" },
      customer: { id: m.customerId },
      branch: null,
      amountSen: 16_770_000,
      isFull: true,
      paidSen: 16_770_000,
      status: "open",
      lot: { points: 1677, remaining: 1677, status: "frozen" },
      raisedBy: { id: staff.sales.id },
    });
    expect(await pointsOf(m)).toMatchObject({ pendingTotal: 0, frozen: 1677, balance: 1460 });
    const again = await raise({ carSaleId: sale.id, amountSen: 100, reason: "Again" }, staff.sales);
    expect(again.status).toBe(409);
  });
});

const reject = (
  id: string,
  who: Cookie = staff.owner,
  body: Json = { password: PASSWORD, reason: "Buffed out free" },
) => t.post("admin", `/api/admin/refund-requests/${id}/reject`, { cookie: who.cookie, body });

describe("the Owner rejecting", () => {
  it("keeps the money where it is and puts the Job's Lot back to Pending, with the reason audited", async () => {
    const { m, job } = await collectedJob();
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    const res = await reject(raised.id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      status: "rejected",
      decidedBy: { id: staff.owner.id },
      refunds: [],
      refundedSen: 0,
      pointsClawedBack: 0,
      lot: { points: 1096, remaining: 1096, status: "pending" },
      canApprove: false,
      canReject: false,
    });
    expect(await pointsOf(m)).toMatchObject({
      pendingTotal: 1096,
      pending: [{ points: 1096, availableAt: myt("2026-12-19 08:00") }],
      frozen: 0,
    });
    expect(await auditOf(m.customerId, "refund.reject")).toEqual([
      expect.objectContaining({ actor: expect.objectContaining({ id: staff.owner.id }), reason: "Buffed out free" }),
    ]);

    const late = await approve(raised.id);
    expect(late.status).toBe(409);
    expect(await problemType(late)).toBe("/problems/request-closed");
    expect((await reject(raised.id)).status).toBe(409);
    expect((await raise({ jobId: job.id, amountSen: 30000, reason: HAZE })).status).toBe(201);
  });

  it("puts a car sale's Lot back too", async () => {
    const { m, sale } = await soldCar();
    const raised = await json<Refund>(
      await raise({ carSaleId: sale.id, amountSen: 1_000_000, reason: "Scratch" }, staff.sales),
    );
    expect((await reject(raised.id)).status).toBe(200);
    expect(await pointsOf(m)).toMatchObject({ pendingTotal: 1677, frozen: 0, balance: 1460 });
  });
});

const publicCar = async (id: string) => (await t.get("root", `/api/public/listings/${id}`)).status;

// the Vouchers a Ready Job's bill offers this Customer: a Fine Polish and a Ceramic Coating at the main Branch
async function vouchersOnNextVisit(customerId: string) {
  const next = await makeJob({ customerId, step: "ready" });
  const res = await t.get("admin", `/api/admin/jobs/${next.id}/bill`, { cookie: staff.desk.cookie });
  expect(res.status).toBe(200);
  return (await json<{ bill: { vouchers: { id: string }[] } }>(res)).bill.vouchers.map((v) => v.id);
}

describe("the Owner approving a car sale's refund", () => {
  it("in full: the money back newest first, Points both ways, the Voucher back and the car back in Stock as a draft", async () => {
    const { m, car, sale, voucher } = await soldCar();
    expect(await vouchersOnNextVisit(m.customerId)).toEqual([sale.welcomeVoucher.id]);
    const raised = await json<Refund>(
      await raise({ carSaleId: sale.id, amountSen: 16_770_000, reason: "Buyer found a fault" }, staff.sales),
    );
    const before = web.calls.length;

    const res = await web.lookDuring(
      () => publicCar(car.id),
      () => approve(raised.id),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      status: "approved",
      refunds: [
        { method: "financing", amountSen: 13_770_000 },
        { method: "bank_transfer", amountSen: 3_000_000 },
      ],
      pointsClawedBack: 1677,
      pointsReturned: 2000,
      lot: { remaining: 0, status: "closed" },
    });
    expect(web.calls.slice(before).map((c) => [c.body, c.seen])).toEqual([[{ tags: LISTINGS_TAGS }, 404]]);

    expect(await pointsOf(m)).toMatchObject({ balance: 3460, pendingTotal: 0, frozen: 0, debt: 0 });
    // the sale had moved her up to Gold; the clawback leaves that to the monthly check
    expect(await tierOf(m)).toMatchObject({ tier: "gold", qualifying: 3460 });

    // the car is Wheelersgate's again, off the public site
    const garage = await t.get("club", "/api/club/vehicles", { cookie: m.cookie });
    const models = (await json<{ vehicles: { model: string }[] }>(garage)).vehicles.map((v) => v.model);
    expect(models).toEqual(["Civic FE"]);
    const drafts = await t.get("admin", "/api/admin/showroom/listings?status=draft", { cookie: staff.sales.cookie });
    expect((await json<{ listings: { id: string }[] }>(drafts)).listings.map((l) => l.id)).toContain(car.id);
    const mine = await t.get("admin", "/api/admin/showroom/my-sales", { cookie: staff.sales.cookie });
    expect((await json<{ sales: { id: string; status: string }[] }>(mine)).sales).toContainEqual(
      expect.objectContaining({ id: sale.id, status: "refunded" }),
    );

    // the car Voucher is back for the next car; the welcome Voucher is gone
    const lookup = await t.post("admin", "/api/admin/showroom/buyer-lookup", {
      cookie: staff.sales.cookie,
      body: { phone: m.phone },
    });
    expect(await json(lookup)).toMatchObject({ customer: { vouchers: [expect.objectContaining({ id: voucher.id })] } });
    expect(await vouchersOnNextVisit(m.customerId)).toEqual([]);
    for (const action of ["vehicle.transfer.reverse", "voucher.cancel", "voucher.restore", "refund.approve"]) {
      expect(await auditOf(m.customerId, action), action).toHaveLength(1);
    }
  });

  it("in part: RM10,000 back from the financing, 100 Points clawed back, and the car stays sold", async () => {
    const { m, car, sale, voucher } = await soldCar();
    const raised = await json<Refund>(
      await raise({ carSaleId: sale.id, amountSen: 1_000_000, reason: "Scratch on delivery" }, staff.sales),
    );
    expect(raised).toMatchObject({ isFull: false });
    const res = await approve(raised.id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      refunds: [{ method: "financing", amountSen: 1_000_000 }],
      pointsClawedBack: 100,
      lot: { points: 1677, remaining: 1577, status: "pending" },
    });
    expect(await pointsOf(m)).toMatchObject({ balance: 1460, pendingTotal: 1577, frozen: 0 });
    expect(await publicCar(car.id)).toBe(200);
    const mine = await t.get("admin", "/api/admin/showroom/my-sales", { cookie: staff.sales.cookie });
    expect((await json<{ sales: { id: string; status: string }[] }>(mine)).sales).toContainEqual(
      expect.objectContaining({ id: sale.id, status: "partly_refunded" }),
    );
    // nothing comes back on a partial refund, and the welcome Voucher stays
    const lookup = await t.post("admin", "/api/admin/showroom/buyer-lookup", {
      cookie: staff.sales.cookie,
      body: { phone: m.phone },
    });
    expect((await json<{ customer: { vouchers: { id: string }[] } }>(lookup)).customer.vouchers).not.toContainEqual(
      expect.objectContaining({ id: voucher.id }),
    );
    expect(await vouchersOnNextVisit(m.customerId)).toEqual([sale.welcomeVoucher.id]);
    // a car sale takes one refund
    const again = await raise({ carSaleId: sale.id, amountSen: 1000, reason: "More" }, staff.sales);
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/not-refundable");
  });
});

const queue = async (who: Cookie, query = "") => {
  const res = await t.get("admin", `/api/admin/refund-requests?${query}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ refunds: Refund[]; nextCursor: string | null }>(res)).refunds;
};

describe("the queue", () => {
  it(
    "shows the Owner everything to decide, a Branch Manager their own Branch's Jobs and Sales the car sales",
    { timeout: 20_000 },
    async () => {
      const { job } = await collectedJob();
      const onJob = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
      const { sale } = await soldCar();
      const onCar = await json<Refund>(
        await raise({ carSaleId: sale.id, amountSen: 500_000, reason: "Dent" }, staff.sales),
      );

      const owners = await queue(staff.owner, "status=open");
      expect(owners.map((r) => r.id)).toEqual(expect.arrayContaining([onJob.id, onCar.id]));
      expect(owners.find((r) => r.id === onJob.id)).toMatchObject({
        status: "open",
        amountSen: 30000,
        reason: HAZE,
        raisedBy: { id: staff.manager.id, name: expect.stringMatching(/^Staff \d+$/) },
        branch: { id: ids.branch },
        lot: { status: "frozen" },
        facts: { visits: 1, refunds: { count: 0, sen: 0 } },
        services: expect.arrayContaining([expect.objectContaining({ en: "Ceramic Coating" })]),
        canApprove: true,
        canReject: true,
      });
      const mine = (await queue(staff.manager)).map((r) => r.id);
      expect(mine).toContain(onJob.id);
      expect(mine).not.toContain(onCar.id);
      expect((await queue(staff.otherManager)).map((r) => r.id)).not.toContain(onJob.id);
      const sales = (await queue(staff.sales)).map((r) => r.id);
      expect(sales).toContain(onCar.id);
      expect(sales).not.toContain(onJob.id);
      expect((await queue(staff.sales)).find((r) => r.id === onCar.id)).toMatchObject({ facts: null, services: [] });
      expect((await queue(staff.owner, "status=approved")).map((r) => r.id)).not.toContain(onJob.id);
    },
  );

  it("pages newest first", { timeout: 20_000 }, async () => {
    for (const amountSen of [1000, 1001, 1002]) {
      const { job } = await collectedJob();
      await raise({ jobId: job.id, amountSen, reason: HAZE });
    }
    const all = await queue(staff.owner, "limit=100");
    expect(all.slice(0, 3).map((r) => r.amountSen)).toEqual([1002, 1001, 1000]);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await t.get("admin", `/api/admin/refund-requests?${query}`, { cookie: staff.owner.cookie });
      const page = await json<{ refunds: Refund[]; nextCursor: string | null }>(res);
      seen.push(...page.refunds.map((r) => r.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((r) => r.id));
  });
});

// what the Job's page and My sales offer for raising one
const onJobPage = async (jobId: string, who: Cookie = staff.manager) => {
  const res = await t.get("admin", `/api/admin/jobs/${jobId}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ refund: Json | null }>(res)).refund;
};

const inMySales = async (saleId: string) => {
  const res = await t.get("admin", "/api/admin/showroom/my-sales", { cookie: staff.sales.cookie });
  expect(res.status).toBe(200);
  return (await json<{ sales: { id: string; refund: Json | null }[] }>(res)).sales.find((s) => s.id === saleId)!.refund;
};

describe("where a request is raised from", () => {
  it("tells a Branch Manager what's left to refund on a collected Job, and when one is already open", async () => {
    const { job } = await collectedJob();
    expect(await onJobPage(job.id)).toEqual({ leftSen: 87750, open: null, canRaise: true });
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    expect(await onJobPage(job.id)).toEqual({
      leftSen: 87750,
      open: { id: raised.id, amountSen: 30000, frozenPoints: 1096 },
      canRaise: false,
    });
    expect((await approve(raised.id)).status).toBe(200);
    expect(await onJobPage(job.id)).toEqual({ leftSen: 57750, open: null, canRaise: true });

    // Front Desk never raises one, and a Job that isn't collected has nothing to refund yet
    expect(await onJobPage(job.id, staff.desk)).toBeNull();
    const { job: ready } = await goldPolishAndCoating();
    expect(await onJobPage(ready.id)).toBeNull();
  });

  it("tells Sales what's left to refund on a completed sale, and nothing more once part of it is refunded", async () => {
    const { sale } = await soldCar();
    expect(await inMySales(sale.id)).toEqual({ leftSen: 16_770_000, open: null, canRaise: true });
    const raised = await json<Refund>(
      await raise({ carSaleId: sale.id, amountSen: 1_000_000, reason: "Scratch on delivery" }, staff.sales),
    );
    expect(await inMySales(sale.id)).toEqual({
      leftSen: 16_770_000,
      open: { id: raised.id, amountSen: 1_000_000, frozenPoints: 1677 },
      canRaise: false,
    });
    expect((await approve(raised.id)).status).toBe(200);
    expect(await inMySales(sale.id)).toEqual({ leftSen: 15_770_000, open: null, canRaise: false });
  });
});

describe("the Owner approving a Job's refund", () => {
  it("needs the Owner's password in the call, and moves nothing without it", async () => {
    const { m, job } = await collectedJob();
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    const wrong = await approve(raised.id, staff.owner, "cccccccccccc");
    expect(wrong.status).toBe(403);
    expect(await problemType(wrong)).toBe("/problems/wrong-password");
    const none = await t.post("admin", `/api/admin/refund-requests/${raised.id}/approve`, {
      cookie: staff.owner.cookie,
      body: {},
    });
    expect(none.status).toBe(400);
    expect(await pointsOf(m)).toMatchObject({ frozen: 1096, pendingTotal: 0 });
    expect((await queue(staff.owner)).find((r) => r.id === raised.id)).toMatchObject({ status: "open", refunds: [] });
  });

  it("approves once when two approvals race", { timeout: 20_000 }, async () => {
    const { m, job } = await collectedJob();
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    const go = () => approve(raised.id);
    const results = await lockedRace(m.customerId, [go, go], "customer");
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await queue(staff.owner)).find((r) => r.id === raised.id)).toMatchObject({
      refundedSen: 30000,
      pointsClawedBack: 374,
    });
    expect(await pointsOf(m)).toMatchObject({ pendingTotal: 722 });
  });

  it("sends RM300 back through the newest payments and claws back 374 of the 1,096 Points, leaving the rest", async () => {
    const { m, job } = await collectedJob();
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    expect(await tierOf(m)).toMatchObject({ tier: "gold", qualifying: 4556 });

    const res = await approve(raised.id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      status: "approved",
      decidedBy: { id: staff.owner.id },
      decidedAt: expect.any(String),
      refunds: [
        { method: "credit_card", amountSen: 27750 },
        { method: "duitnow_qr", amountSen: 2250 },
      ],
      refundedSen: 30000,
      pointsClawedBack: 374,
      pointsReturned: 0,
      lot: { points: 1096, remaining: 722, status: "pending" },
      canApprove: false,
      canReject: false,
    });

    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 1460, pendingTotal: 722, frozen: 0, debt: 0 });
    expect(points.movements.map((x) => [x.type, x.category, x.points, x.balanceAfter])[0]).toEqual([
      "clawback",
      "job_refund",
      -374,
      1460,
    ]);
    // the Tier waits for the monthly check
    expect(await tierOf(m)).toMatchObject({ tier: "gold", qualifying: 4182 });

    // only RM577.50 is left to refund
    const more = await raise({ jobId: job.id, amountSen: 57751, reason: HAZE });
    expect(more.status).toBe(422);
  });

  it("on a full refund sends everything back, the Deposit last, and returns the spent Points and the Voucher", async () => {
    const { m, job, voucher, soonest } = await collectedJob({ soonest: "2026-12-30", voucher: "2027-03-01" });
    expect((await pointsOf(m)).expiringSoon).toEqual([]);
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 87750, reason: HAZE }));

    const res = await approve(raised.id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      status: "approved",
      isFull: true,
      refunds: [
        { method: "credit_card", amountSen: 27750 },
        { method: "duitnow_qr", amountSen: 50000 },
        { method: "duitnow_qr", amountSen: 10000 },
      ],
      refundedSen: 87750,
      pointsClawedBack: 1096,
      pointsReturned: 2000,
      lot: { remaining: 0, status: "closed" },
    });

    // the 2,000 spent come back with their own Lots' expiry, and don't count toward Tier
    const points = await pointsOf(m);
    expect(points).toMatchObject({
      balance: 3460,
      spendable: 3460,
      pendingTotal: 0,
      frozen: 0,
      debt: 0,
      expiringSoon: [{ points: 1000, expiresAt: myt("2026-12-30 12:00") }],
    });
    expect(
      points.movements
        .slice(0, 3)
        .map((x) => [x.type, x.category, x.points])
        .sort(),
    ).toEqual([
      ["clawback", "job_refund", -1096],
      ["return", "refund_return", 1000],
      ["return", "refund_return", 1000],
    ]);
    expect(await tierOf(m)).toMatchObject({ tier: "gold", qualifying: 3460 });
    const returned = await auditOf(m.customerId, "points.return");
    expect(returned.map((e) => (e.after as Json).originLotId)).toContain(soonest);

    // the Voucher is usable again on the next visit
    const next = await makeJob({ customerId: m.customerId, step: "ready" });
    const bill = await t.get("admin", `/api/admin/jobs/${next.id}/bill`, { cookie: staff.desk.cookie });
    expect((await json<{ bill: { vouchers: { id: string }[] } }>(bill)).bill.vouchers.map((v) => v.id)).toEqual([
      voucher.id,
    ]);
    expect(await auditOf(m.customerId, "voucher.restore")).toHaveLength(1);
    expect((await raise({ jobId: job.id, amountSen: 1, reason: HAZE })).status).toBe(422);
  });

  it("calls the rest after a partial refund a partial refund too, so nothing spent comes back", async () => {
    const { m, job } = await collectedJob();
    const first = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    expect((await approve(first.id)).status).toBe(200);

    const rest = await json<Refund>(await raise({ jobId: job.id, amountSen: 57750, reason: HAZE }));
    expect(rest).toMatchObject({ isFull: false, paidSen: 87750, refundedSen: 30000 });
    expect(rest).toMatchObject({ facts: { visits: 1, refunds: { count: 1, sen: 30000 } } });
    const res = await approve(rest.id);
    expect(res.status).toBe(200);
    // floor(1,096 x 577.50 / 877.50) = 721, out of the 722 left in the Lot
    expect(await json(res)).toMatchObject({
      refunds: [
        { method: "duitnow_qr", amountSen: 47750 },
        { method: "duitnow_qr", amountSen: 10000 },
      ],
      refundedSen: 87750,
      pointsClawedBack: 721,
      lot: { points: 1096, remaining: 1, status: "pending" },
    });
    expect(await pointsOf(m)).toMatchObject({ balance: 1460, pendingTotal: 1, debt: 0 });
    expect(await tierOf(m)).toMatchObject({ qualifying: 3461 });
    expect(await auditOf(m.customerId, "points.return")).toEqual([]);
    expect(await vouchersOnNextVisit(m.customerId)).toEqual([]);
  });

  it("gives back one Lot once, however many times the Job spent from it", async () => {
    const m = await makeClubCustomer("en", "gold");
    const [only] = await giveLots(m.customerId, [{ points: 3460, expires: "2028-06-01" }]);
    const job = await makeJob({ customerId: m.customerId, step: "ready" });
    const counter = (points: number, method: string, amountSen: number) =>
      t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
        cookie: staff.desk.cookie,
        body: { points, payments: [{ method, amountSen }] },
      });
    // 1,000 Points and RM847.50, that payment voided, then 1,000 more Points and RM797.50
    const firstPaid = await counter(1000, "duitnow_qr", 84750);
    expect(firstPaid.status).toBe(201);
    const [keyed] = (await json<{ payments: { id: string }[] }>(firstPaid)).payments;
    const voided = await t.post("admin", `/api/admin/payments/${keyed!.id}/void`, {
      cookie: staff.desk.cookie,
      body: { approverLoginId: staff.manager.id, pin: PIN, reason: "Keyed the wrong amount" },
    });
    expect(voided.status).toBe(200);
    expect((await counter(1000, "credit_card", 79750)).status).toBe(201);
    const collected = await t.post("admin", `/api/admin/jobs/${job.id}/collect`, { cookie: staff.desk.cookie });
    expect(collected.status).toBe(200);
    expect(await pointsOf(m)).toMatchObject({ balance: 1460, pendingTotal: 1121 });

    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 89750, reason: HAZE }));
    expect(raised).toMatchObject({ isFull: true, paidSen: 89750 });
    const res = await approve(raised.id);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      refunds: [
        { method: "credit_card", amountSen: 79750 },
        { method: "duitnow_qr", amountSen: 10000 },
      ],
      pointsClawedBack: 1121,
    });
    expect(await pointsOf(m)).toMatchObject({ balance: 3460, pendingTotal: 0, debt: 0 });
    const returned = await auditOf(m.customerId, "points.return");
    expect(returned.map((e) => [(e.after as Json).points, (e.after as Json).originLotId])).toEqual([[2000, only]]);
  });
});

describe("who is refused", () => {
  const ownOwner = {} as { id: string; cookie: string; customerId: string };
  const ownSales = {} as { id: string; cookie: string; customerId: string };
  beforeAll(async () => {
    for (const [role, who] of [
      ["owner", ownOwner],
      ["sales", ownSales],
    ] as const) {
      const own = await makeCustomer(pg.db);
      const row = await makeStaff(pg.db, role, null, { customerId: own.id, phone: own.phone });
      Object.assign(who, { id: row.id, customerId: own.id, cookie: await signInStaff(t, row.email!) });
    }
  });

  const decide = (id: string, who: Cookie) => [
    approve(id, who),
    t.post("admin", `/api/admin/refund-requests/${id}/reject`, {
      cookie: who.cookie,
      body: { password: PASSWORD, reason: "No" },
    }),
  ];
  const refused = async (calls: (Response | Promise<Response>)[], status = 403) => {
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(status);
      if (status === 403) expect(await problemType(res)).toBe("/problems/forbidden");
    }
  };

  it("refuses Front Desk and Detailers everything, and the wrong side its kind of refund", async () => {
    const { m, job } = await collectedJob();
    const { sale } = await soldCar();
    const waiting = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    for (const who of [staff.desk, staff.detailer]) {
      await refused([
        raise({ jobId: job.id, amountSen: 1000, reason: HAZE }, who),
        t.get("admin", "/api/admin/refund-requests", { cookie: who.cookie }),
        ...decide(waiting.id, who),
        // a role that never decides can't learn which ids exist
        ...decide(uuid(), who),
      ]);
    }
    // Sales refunds car sales only, a Branch Manager Jobs only
    await refused([
      raise({ jobId: job.id, amountSen: 1000, reason: HAZE }, staff.sales),
      raise({ carSaleId: sale.id, amountSen: 1000, reason: HAZE }, staff.manager),
    ]);
    // only the Owner decides
    for (const who of [staff.manager, staff.sales]) await refused(decide(waiting.id, who));
    expect(await pointsOf(m)).toMatchObject({ frozen: 1096 });
    expect((await queue(staff.owner)).find((r) => r.id === waiting.id)).toMatchObject({ status: "open" });
  });

  it("refuses a Branch Manager another Branch's Job", async () => {
    const { m, job } = await collectedJob();
    await refused([raise({ jobId: job.id, amountSen: 1000, reason: HAZE }, staff.otherManager)]);
    expect(await pointsOf(m)).toMatchObject({ frozen: 0, pendingTotal: 1096 });
  });

  it("refuses anyone, the Owner included, their own linked Customer", async () => {
    const managersOwn = await makeJob({ customerId: ownManager.customerId, step: "collected" });
    await refused([raise({ jobId: managersOwn.id, amountSen: 1000, reason: HAZE }, ownManager)]);

    const car = await makeListing(pg.db);
    const sold = await t.post("admin", "/api/admin/showroom/sales", {
      cookie: staff.sales.cookie,
      body: {
        listingId: car.id,
        buyerCustomerId: ownSales.customerId,
        points: 0,
        payments: [{ method: "bank_transfer", amountSen: 16_880_000, reference: "TT-OWN-1" }],
      },
    });
    const sale = await json<{ id: string }>(sold);
    await refused([raise({ carSaleId: sale.id, amountSen: 1000, reason: HAZE }, ownSales)]);

    // someone else raises it; the Owner still can't decide it for themselves
    const ownersOwn = await makeJob({ customerId: ownOwner.customerId, step: "collected" });
    await refused([raise({ jobId: ownersOwn.id, amountSen: 1000, reason: HAZE }, ownOwner)]);
    const waiting = await json<Refund>(await raise({ jobId: ownersOwn.id, amountSen: 5000, reason: HAZE }));
    expect((await queue(ownOwner)).find((r) => r.id === waiting.id)).toMatchObject({
      canApprove: false,
      canReject: false,
    });
    await refused(decide(waiting.id, ownOwner));
    expect((await queue(staff.owner)).find((r) => r.id === waiting.id)).toMatchObject({
      status: "open",
      canApprove: true,
    });
  });

  it("is only on the admin site, with an admin session", async () => {
    const { m, job } = await collectedJob();
    const waiting = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    const body = { jobId: job.id, amountSen: 1000, reason: HAZE };
    const decision = { password: PASSWORD, reason: "No" };
    for (const site of ["club", "root"] as const) {
      const cookie = staff.owner.cookie;
      await refused([
        t.post(site, "/api/admin/refund-requests", { cookie, body }),
        t.get(site, "/api/admin/refund-requests", { cookie }),
        t.post(site, `/api/admin/refund-requests/${waiting.id}/approve`, { cookie, body: decision }),
        t.post(site, `/api/admin/refund-requests/${waiting.id}/reject`, { cookie, body: decision }),
      ]);
    }
    // a Customer's Member App session means nothing here
    await refused(
      [
        raise(body, m),
        t.get("admin", "/api/admin/refund-requests", { cookie: m.cookie }),
        ...decide(waiting.id, m),
        raise(body, {}),
      ],
      401,
    );
    expect(await pointsOf(m)).toMatchObject({ frozen: 1096 });
  });

  it("answers 404 for a Job, car sale or request that isn't there", async () => {
    await refused([raise({ jobId: uuid(), amountSen: 1000, reason: HAZE })], 404);
    await refused([raise({ carSaleId: uuid(), amountSen: 1000, reason: HAZE }, staff.sales)], 404);
    await refused(decide(uuid(), staff.owner), 404);
  });

  it("rejects invalid input against the contract", async () => {
    const { m, job } = await collectedJob();
    const { sale } = await soldCar();
    const waiting = await json<Refund>(await raise({ jobId: job.id, amountSen: 30000, reason: HAZE }));
    for (const body of [
      { jobId: job.id, amountSen: 0, reason: HAZE },
      { jobId: job.id, amountSen: 10.5, reason: HAZE },
      { jobId: job.id, amountSen: -100, reason: HAZE },
      { jobId: job.id, amountSen: 200_000_000, reason: HAZE },
      { jobId: job.id, amountSen: 1000, reason: "   " },
      { jobId: job.id, amountSen: 1000 },
      { jobId: job.id, carSaleId: sale.id, amountSen: 1000, reason: HAZE },
      { jobId: "nope", amountSen: 1000, reason: HAZE },
      { amountSen: 1000, reason: HAZE },
      { jobId: job.id, amountSen: 1000, reason: HAZE, isFull: true },
    ]) {
      expect((await raise(body)).status, JSON.stringify(body)).toBe(400);
    }
    const path = (action: string, id = waiting.id) => `/api/admin/refund-requests/${id}/${action}`;
    for (const [action, body] of [
      ["approve", { password: "" }],
      ["approve", { password: PASSWORD, amountSen: 100 }],
      ["reject", { password: PASSWORD }],
      ["reject", { password: PASSWORD, reason: "" }],
      ["reject", { reason: "No" }],
    ] as const) {
      const res = await t.post("admin", path(action), { cookie: staff.owner.cookie, body });
      expect(res.status, `${action} ${JSON.stringify(body)}`).toBe(400);
    }
    const bad = await t.post("admin", path("approve", "nope"), {
      cookie: staff.owner.cookie,
      body: { password: PASSWORD },
    });
    expect(bad.status).toBe(400);
    for (const query of ["status=pending", "limit=0", "limit=101", "cursor=nope", "branchId=x"]) {
      const res = await t.get("admin", `/api/admin/refund-requests?${query}`, { cookie: staff.owner.cookie });
      expect(res.status, query).toBe(400);
    }
    expect(await pointsOf(m)).toMatchObject({ frozen: 1096 });
    expect((await queue(staff.owner)).find((r) => r.id === waiting.id)).toMatchObject({ status: "open" });
  });
});

// the Demo Clock only moves forward, so these come last
describe("once time has passed", () => {
  const counter = (jobId: string, body: Json) =>
    t.post("admin", `/api/admin/jobs/${jobId}/counter-checkout`, { cookie: staff.desk.cookie, body });

  it("turns what the spent Lot can no longer cover into Points Debt", { timeout: 30_000 }, async () => {
    const m = await makeClubCustomer();
    const first = await makeJob({ customerId: m.customerId, step: "ready" });
    expect(
      (await counter(first.id, { points: 0, payments: [{ method: "duitnow_qr", amountSen: 95000 }] })).status,
    ).toBe(201);
    const collected = await t.post("admin", `/api/admin/jobs/${first.id}/collect`, { cookie: staff.desk.cookie });
    expect(collected.status).toBe(200);
    await clockTo("2026-12-20 08:00");
    expect(await pointsOf(m)).toMatchObject({ balance: 1050, spendable: 1050 });

    // 1,000 of the Job's 1,050 Points go on the next visit
    const second = await makeJob({ customerId: m.customerId, step: "ready" });
    expect(
      (await counter(second.id, { points: 1000, payments: [{ method: "duitnow_qr", amountSen: 90000 }] })).status,
    ).toBe(201);
    const raised = await json<Refund>(await raise({ jobId: first.id, amountSen: 105000, reason: HAZE }));
    expect(raised).toMatchObject({ isFull: true, lot: { remaining: 50, status: "frozen" } });
    expect(await pointsOf(m)).toMatchObject({ balance: 0, frozen: 50 });

    const res = await approve(raised.id);
    expect(await json(res)).toMatchObject({ pointsClawedBack: 1050, lot: { remaining: 0, status: "closed" } });
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: -1000, debt: 1000, spendable: 0, frozen: 0 });
    expect(points.movements.map((x) => [x.type, x.points, x.balanceAfter])[0]).toEqual(["clawback", -1050, -1000]);
    expect(await tierOf(m)).toMatchObject({ tier: "silver", qualifying: 0 });
  });

  it("gives back neither spent Points nor a Voucher whose expiry has passed", { timeout: 30_000 }, async () => {
    const { m, job } = await collectedJob({ soonest: "2026-12-21", voucher: "2026-12-21" });
    const raised = await json<Refund>(await raise({ jobId: job.id, amountSen: 87750, reason: HAZE }));
    await clockTo("2026-12-23 08:00");

    const res = await approve(raised.id);
    expect(await json(res)).toMatchObject({ status: "approved", pointsClawedBack: 1096 });
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 2460, pendingTotal: 0, frozen: 0, expiringSoon: [] });
    expect(points.movements.filter((x) => x.type === "return").map((x) => x.points)).toEqual([1000]);
    expect(await vouchersOnNextVisit(m.customerId)).toEqual([]);
    expect(await auditOf(m.customerId, "voucher.restore")).toEqual([]);
  });
});
