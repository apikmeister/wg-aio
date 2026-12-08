import { afterAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { RefundRequestView } from "@wg/contract";
import { dueJobs } from "../src/bootstrap.js";
import { createCacheRefresher } from "../src/cache.js";
import { sha256 } from "../src/auth/tokens.js";
import { createDueRunner } from "../src/due/runner.js";
import * as s from "../src/db/schema/index.js";
import { json, overHttp } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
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
const { ids, staff, giveLots, giveVoucher, goldPolishAndCoating, lockedRace, makeClubCustomer } = billingWorld(pg, t);
const { pointsOf } = overHttp(t);

type Json = Record<string, unknown>;
type Refund = z.infer<typeof RefundRequestView>;

const HAZE = "Coating haze on the bonnet a few days after collection";

const raise = (body: Json, who: Cookie = staff.manager) =>
  t.post("admin", "/api/admin/refund-requests", { cookie: who.cookie, body });

const auditOf = async (customerId: string, action: string) => {
  const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, {
    cookie: staff.owner.cookie,
  });
  expect(res.status).toBe(200);
  return (await json<{ entries: Json[] }>(res)).entries;
};

// Gold, RM997.50 after the discount: RM100 Deposit online, a RM20 Voucher, 2,000 Points, then RM500 + RM277.50 at the counter
async function collectedJob() {
  const { m, job, soonest, later } = await goldPolishAndCoating();
  const token = `voucher-qr-${job.id}`;
  const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, tokenHash: sha256(token) });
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
  return { m, job, voucher, soonest, later };
}

// made-up Stock, written straight in
async function makeListing() {
  const [car] = await pg.db
    .insert(s.vehicle)
    .values({ make: "Mercedes-Benz", model: "C200 Avantgarde", year: 2021, sizeClass: "M", isStock: true })
    .returning();
  const [row] = await pg.db
    .insert(s.listing)
    .values({
      vehicleId: car!.id,
      priceSen: 16_880_000,
      description: { en: "2021 Mercedes-Benz C200 Avantgarde, 38,000 km." },
      body: "Sedan",
      transmission: "Automatic",
      mileageKm: 38000,
      status: "available",
      published: true,
    })
    .returning();
  return row!;
}

// the C200 at RM168,800, less 2,000 Points and a RM1,000 car Voucher: RM30,000 down, RM137,700 financed
async function soldCar() {
  const car = await makeListing();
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

const queue = async (who: Cookie, query = "") => {
  const res = await t.get("admin", `/api/admin/refund-requests?${query}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ refunds: Refund[]; nextCursor: string | null }>(res)).refunds;
};

describe("the queue", () => {
  it("shows the Owner everything to decide, a Branch Manager their own Branch's Jobs and Sales the car sales", async () => {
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
    expect((await queue(staff.owner, "status=approved")).map((r) => r.id)).not.toContain(onJob.id);
  });

  it("pages newest first", async () => {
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
