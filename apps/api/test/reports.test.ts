import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { rollUpFinishedDays } from "../src/reports/rollups.js";
import { authApp, HOUR, json, overHttp } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, PIN, problemType } from "./billing.js";
import type { Who } from "./billing.js";
import { useDb } from "./db.js";
import { makeCarSale, makeCustomer, makeVehicle, sourceKey } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg, {}, (d) => ({ runDue: createDueRunner(pg.appPool, [rollUpFinishedDays(d)]) }));
const { ids, bays, staff, lines, makeClubCustomer, makeJob, giveLots, setManagerPins } = billingWorld(pg, t);
const { runDue } = overHttp(t);

type Site = "admin" | "club" | "root";
type Json = Record<string, unknown>;
const RM = 100;
const NO_BRANCH = "0193b2f0-0000-7000-8000-000000000000";

// the Demo Clock at a MYT wall time; real time stays put
async function clockAt(local: string) {
  const offset = Date.parse(myt(local)) - t.now().getTime();
  await pg.owner.query(
    `INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE SET clock_offset_ms = excluded.clock_offset_ms`,
    [offset],
  );
}

const get = (path: string, who: Cookie, site: Site = "admin") => t.get(site, path, { cookie: who.cookie });

async function read<T = Json>(path: string, who: Cookie = staff.owner) {
  const res = await get(path, who);
  expect(res.status, path).toBe(200);
  return json<T>(res);
}

// a Ready Job with one custom line and no Deposit, unless asked
const readyJob = (priceSen: number, branch = ids.branch, depositSen = 0) =>
  makeJob({ step: "ready", work: [lines.custom(priceSen)], depositSen, branch });

type Paid = { id: string; method: string; amountSen: number };
async function payAtCounter(jobId: string, payments: { method: string; amountSen: number }[], who: Who) {
  const res = await t.post("admin", `/api/admin/jobs/${jobId}/counter-checkout`, {
    cookie: who.cookie,
    body: { points: 0, payments },
  });
  expect(res.status).toBe(201);
  const { payments: paid } = await json<{ payments: Paid[] }>(res);
  // in the order they were paid; callers read only as many as they paid
  return paid as [Paid, Paid];
}

async function voidPayment(paymentId: string, who: Who, approver: Who) {
  const res = await t.post("admin", `/api/admin/payments/${paymentId}/void`, {
    cookie: who.cookie,
    body: { approverLoginId: approver.id, pin: PIN, reason: "Wrong card" },
  });
  expect(res.status).toBe(200);
}

// an hour's Booking nobody came for; a Deposit is paid online on 8 Dec, then kept or refunded
let spareBay = 150;
async function noShow(local: string, branchId: string, deposit: "kept" | "refunded" | null) {
  const customer = await makeCustomer(pg.db);
  const vehicle = await makeVehicle(pg.db, customer.id);
  const start = new Date(myt(local));
  const [booking] = await pg.db
    .insert(s.booking)
    .values({
      code: `B${uuid().slice(-8).toUpperCase()}`,
      branchId,
      bayId: bays[--spareBay]!,
      timeRange: `[${start.toISOString()},${new Date(start.getTime() + HOUR).toISOString()})`,
      customerId: customer.id,
      vehicleId: vehicle.id,
      kind: "service",
      status: "no_show",
      sizeClass: "M",
      depositRequiredSen: deposit ? 100 * RM : 0,
      depositOutcome: deposit,
      source: "online",
      createdByLoginId: staff.desk.id,
      qrTokenHash: Buffer.from(uuid()),
    })
    .returning();
  if (!deposit) return;
  await pg.db.insert(s.payment).values({
    bookingId: booking!.id,
    companyId: ids.detailing,
    branchId,
    kind: "deposit",
    channel: "online",
    method: "fpx",
    amountSen: 100 * RM,
    status: "succeeded",
    paidAt: new Date(myt("2026-12-08 12:00")),
    sourceKey: sourceKey(),
  });
}

// one Member's Points over November and December, two Customers in Points Debt, and a Lot still pending
async function pointsStory() {
  const member = await makeCustomer(pg.db);
  const [detailingLot, automotivesLot] = (await giveLots(member.id, [
    { points: 1000, expires: "2028-06-01" },
    { points: 400, expires: "2028-06-01", company: ids.automotives },
  ])) as [string, string];
  await giveLots((await makeCustomer(pg.db)).id, [{ points: 200, expires: "2028-01-01", status: "pending" }]);
  await makeCustomer(pg.db, { pointsBalance: -150 });
  await makeCustomer(pg.db, { pointsBalance: -50 });

  let balance = 0;
  const move = async (
    local: string,
    type: "earn" | "spend" | "expire" | "clawback" | "adjust",
    category: (typeof s.pointsMovement.$inferInsert)["category"],
    points: number,
    at: { company: string; branch: string | null; lot?: string },
  ) => {
    balance += points;
    const [m] = await pg.db
      .insert(s.pointsMovement)
      .values({
        customerId: member.id,
        type,
        category,
        points,
        balanceAfter: balance,
        companyId: at.company,
        branchId: at.branch,
        at: new Date(myt(local)),
        sourceKey: sourceKey(),
      })
      .returning();
    if (at.lot) await pg.db.insert(s.pointsMovementLot).values({ movementId: m!.id, lotId: at.lot, points });
  };
  const detailing = { company: ids.detailing, branch: ids.branch };
  await move("2026-11-05 10:00", "earn", "job_payment", 500, detailing);
  await move("2026-11-20 00:05", "expire", "scheduled_expiry", -100, { company: ids.detailing, branch: null });
  await move("2026-12-11 12:00", "earn", "job_payment", 300, detailing);
  // Wheelersgate Automotives Points spent on detailing
  await move("2026-12-11 13:00", "spend", "detailing_checkout", -200, { ...detailing, lot: automotivesLot });
  await move("2026-12-11 14:00", "clawback", "job_refund", -50, detailing);
  // and today WG Detailing Points off a car
  await move("2026-12-12 10:30", "spend", "car_purchase_discount", -120, {
    company: ids.automotives,
    branch: null,
    lot: detailingLot,
  });
  await move("2026-12-12 10:45", "adjust", "goodwill", 40, detailing);
}

// the mock refund of a collected Job, back to the card it came from
async function refund(of: Paid & { jobId: string }, amountSen: number, local: string) {
  const [row] = await pg.db
    .insert(s.payment)
    .values({
      jobId: of.jobId,
      companyId: ids.detailing,
      branchId: ids.branch,
      kind: "refund",
      channel: "counter",
      method: of.method as "credit_card",
      amountSen,
      refundsPaymentId: of.id,
      status: "succeeded",
      paidAt: new Date(myt(local)),
      sourceKey: sourceKey(),
    })
    .returning();
  return row!;
}

const W = {} as {
  p1: Paid & { jobId: string; jobCode: string };
  p2: { code: string };
  p2Voided: Paid;
  p2Again: Paid;
  p3Paid: Paid;
  t1Job: { id: string; code: string; bookingId: string | null };
  t1Qr: Paid;
  t1Voided: Paid;
  t1Again: Paid;
  t1Refund: { id: string };
  t2Job: { code: string };
};

// two past days rolled up overnight, then a morning at the counter today, 12 Dec
beforeAll(async () => {
  await setManagerPins();

  await clockAt("2026-12-10 11:00");
  const p1 = await readyJob(300 * RM);
  const [p1Paid] = await payAtCounter(p1.id, [{ method: "credit_card", amountSen: 300 * RM }], staff.desk);
  W.p1 = { ...p1Paid!, jobId: p1.id, jobCode: p1.code };

  await clockAt("2026-12-11 10:00");
  const p2 = await readyJob(200 * RM);
  W.p2 = p2;
  [W.p2Voided] = await payAtCounter(p2.id, [{ method: "debit_card", amountSen: 200 * RM }], staff.desk);
  await clockAt("2026-12-11 10:05");
  await voidPayment(W.p2Voided!.id, staff.desk, staff.manager);
  await clockAt("2026-12-11 10:10");
  [W.p2Again] = await payAtCounter(p2.id, [{ method: "credit_card", amountSen: 200 * RM }], staff.desk);

  await clockAt("2026-12-11 15:00");
  const p3 = await readyJob(500 * RM, ids.otherBranch);
  [W.p3Paid] = await payAtCounter(p3.id, [{ method: "duitnow_qr", amountSen: 500 * RM }], staff.owner);
  await refund(W.p1, 50 * RM, "2026-12-11 16:00");
  // a car paid for by bank transfer, money with no Branch
  await pg.db.insert(s.payment).values({
    carSaleId: (await makeCarSale(pg.db)).id,
    companyId: ids.automotives,
    kind: "car_sale",
    channel: "showroom",
    method: "bank_transfer",
    amountSen: 85_000 * RM,
    status: "succeeded",
    paidAt: new Date(myt("2026-12-11 17:00")),
    sourceKey: sourceKey(),
  });

  await noShow("2026-12-11 10:00", ids.branch, "kept");
  await noShow("2026-12-11 14:00", ids.branch, null);
  await noShow("2026-12-12 09:00", ids.otherBranch, "refunded");
  await pointsStory();

  // overnight, the finished days are rolled up
  await clockAt("2026-12-12 08:00");
  expect((await runDue()).status).toBe(200);

  // a RM100 Deposit paid online at 08:00, then the RM200 left split across two cards
  await clockAt("2026-12-12 09:00");
  const t1 = await readyJob(300 * RM, ids.branch, 100 * RM);
  W.t1Job = t1;
  [W.t1Qr, W.t1Voided] = await payAtCounter(
    t1.id,
    [
      { method: "duitnow_qr", amountSen: 150 * RM },
      { method: "debit_card", amountSen: 50 * RM },
    ],
    staff.desk,
  );
  await clockAt("2026-12-12 09:05");
  await voidPayment(W.t1Voided!.id, staff.desk, staff.manager);
  await clockAt("2026-12-12 09:10");
  [W.t1Again] = await payAtCounter(t1.id, [{ method: "credit_card", amountSen: 50 * RM }], staff.desk);
  W.t1Refund = await refund(W.p1, 30 * RM, "2026-12-12 10:00");

  await clockAt("2026-12-12 11:00");
  const t2 = await readyJob(400 * RM, ids.otherBranch);
  W.t2Job = t2;
  await payAtCounter(t2.id, [{ method: "credit_card", amountSen: 400 * RM }], staff.owner);

  await clockAt("2026-12-12 12:00");
}, 120_000);

const takings = (query: string, who: Cookie, site: Site = "admin") =>
  get(`/api/admin/reports/takings?${query}`, who, site);

describe("Today's takings", () => {
  it("shows a Branch's payments today by method, voids and refunds included, with totals", async () => {
    const day = await read(`/api/admin/reports/takings?branchId=${ids.branch}`, staff.desk);
    const zero = { paidSen: 0, refundedSen: 0, voidedSen: 0, netSen: 0 };
    expect(day).toMatchObject({
      branch: { id: ids.branch },
      date: "2026-12-12",
      asOf: "2026-12-12T12:00:00+08:00",
      lines: [
        { channel: "counter", method: "duitnow_qr", ...zero, paidSen: 150 * RM, netSen: 150 * RM },
        { channel: "counter", method: "debit_card", ...zero, voidedSen: 50 * RM },
        { channel: "counter", method: "credit_card", ...zero, paidSen: 50 * RM, refundedSen: 30 * RM, netSen: 20 * RM },
        { channel: "online", method: "duitnow_qr", ...zero, paidSen: 100 * RM, netSen: 100 * RM },
        { channel: "online", method: "fpx", ...zero },
        { channel: "online", method: "card", ...zero },
      ],
      totals: { paidSen: 300 * RM, refundedSen: 30 * RM, voidedSen: 50 * RM, netSen: 270 * RM },
    });
    const payment = {
      jobCode: null,
      bookingCode: null,
      voidReason: null,
      replacesPaymentId: null,
      replacedByPaymentId: null,
      refundsPaymentId: null,
    };
    expect((day as { payments: unknown[] }).payments).toEqual([
      {
        ...payment,
        id: expect.any(String),
        paidAt: "2026-12-12T08:00:00+08:00",
        kind: "deposit",
        channel: "online",
        method: "duitnow_qr",
        amountSen: 100 * RM,
        status: "succeeded",
        netSen: 100 * RM,
        bookingCode: expect.stringMatching(/^B/),
      },
      {
        ...payment,
        id: W.t1Qr.id,
        paidAt: "2026-12-12T09:00:00+08:00",
        kind: "balance",
        channel: "counter",
        method: "duitnow_qr",
        amountSen: 150 * RM,
        status: "succeeded",
        netSen: 150 * RM,
        jobCode: W.t1Job.code,
      },
      {
        ...payment,
        id: W.t1Voided.id,
        paidAt: "2026-12-12T09:00:00+08:00",
        kind: "balance",
        channel: "counter",
        method: "debit_card",
        amountSen: 50 * RM,
        status: "voided",
        netSen: 0,
        jobCode: W.t1Job.code,
        voidReason: "Wrong card",
        replacedByPaymentId: W.t1Again.id,
      },
      {
        ...payment,
        id: W.t1Again.id,
        paidAt: "2026-12-12T09:10:00+08:00",
        kind: "balance",
        channel: "counter",
        method: "credit_card",
        amountSen: 50 * RM,
        status: "succeeded",
        netSen: 50 * RM,
        jobCode: W.t1Job.code,
        replacesPaymentId: W.t1Voided.id,
      },
      {
        ...payment,
        id: W.t1Refund.id,
        paidAt: "2026-12-12T10:00:00+08:00",
        kind: "refund",
        channel: "counter",
        method: "credit_card",
        amountSen: 30 * RM,
        status: "succeeded",
        netSen: -30 * RM,
        jobCode: W.p1.jobCode,
        refundsPaymentId: W.p1.id,
      },
    ]);
  });

  it("lets a Branch Manager and the Owner see a past day too, still live", async () => {
    const past = await read(`/api/admin/reports/takings?branchId=${ids.branch}&date=2026-12-11`, staff.manager);
    expect(past).toMatchObject({
      date: "2026-12-11",
      totals: { paidSen: 200 * RM, refundedSen: 50 * RM, voidedSen: 200 * RM, netSen: 150 * RM },
    });
    const other = await read(`/api/admin/reports/takings?branchId=${ids.otherBranch}`);
    expect(other).toMatchObject({
      branch: { id: ids.otherBranch },
      totals: { paidSen: 400 * RM, refundedSen: 0, voidedSen: 0, netSen: 400 * RM },
    });
  });

  it("shows a day with no payments yet as zeros and an empty list", async () => {
    const empty = await read<{ payments: unknown[]; totals: Json }>(
      `/api/admin/reports/takings?branchId=${ids.branch}&date=2026-12-09`,
      staff.manager,
    );
    expect(empty.payments).toEqual([]);
    expect(empty.totals).toEqual({ paidSen: 0, refundedSen: 0, voidedSen: 0, netSen: 0 });
  });

  it("keeps Front Desk to today at their own Branch, and a Branch Manager to their own Branch", async () => {
    const refused = async (res: Response) => {
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    };
    await refused(await takings(`branchId=${ids.otherBranch}`, staff.desk));
    await refused(await takings(`branchId=${ids.branch}&date=2026-12-11`, staff.desk));
    await refused(await takings(`branchId=${ids.otherBranch}`, staff.manager));
    expect((await takings(`branchId=${ids.branch}&date=2026-12-12`, staff.desk)).status).toBe(200);
  });

  it("refuses Sales, a Detailer, a club session, no session and the wrong site", async () => {
    for (const who of [staff.sales, staff.detailer]) {
      expect((await takings(`branchId=${ids.branch}`, who)).status).toBe(403);
    }
    const member = await makeClubCustomer();
    expect((await takings(`branchId=${ids.branch}`, member)).status).toBe(401);
    expect((await takings(`branchId=${ids.branch}`, member, "club")).status).toBe(403);
    expect((await takings(`branchId=${ids.branch}`, {})).status).toBe(401);
    expect((await takings(`branchId=${ids.branch}`, staff.owner, "club")).status).toBe(403);
    expect((await takings(`branchId=${ids.branch}`, staff.owner, "root")).status).toBe(403);
  });

  it("tells the Owner when there's no such Branch", async () => {
    const res = await takings(`branchId=${NO_BRANCH}`, staff.owner);
    expect(res.status).toBe(404);
    expect(await problemType(res)).toBe("/problems/not-found");
  });

  it("rejects a missing or malformed Branch, a bad date and unknown fields", async () => {
    for (const query of [
      "",
      "branchId=nope",
      `branchId=${ids.branch}&date=12-12-2026`,
      `branchId=${ids.branch}&date=2026-02-30`,
      `branchId=${ids.branch}&extra=1`,
    ]) {
      const res = await takings(query, staff.owner);
      expect(res.status, query).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
  });
});

// what a report sums for one method or Branch
const money = (paidSen: number, refundedSen: number, netSen: number, voidedSen: number, replacementSen: number) => ({
  paidSen,
  refundedSen,
  netSen,
  voidedSen,
  replacementSen,
});

type Reconciled = {
  from: string;
  to: string;
  live: boolean;
  branches: { branch: { id: string }; methods: Json[]; totals: Json; voids: Json[] }[];
  methods: Json[];
  totals: Json;
  noBranch: { methods: Json[]; totals: Json } | null;
};

const branchIn = <T extends { branch: { id: string } }>(r: { branches: T[] }, id: string) =>
  r.branches.find((b) => b.branch.id === id)!;

describe("Payments reconciled", () => {
  it("sums the rolled-up days and today live, by Branch and method, voids next to their replacements", async () => {
    const r = await read<Reconciled>(`/api/admin/reports/payments?from=2026-12-10&to=2026-12-12`);
    expect(r).toMatchObject({ from: "2026-12-10", to: "2026-12-12", live: true, asOf: "2026-12-12T12:00:00+08:00" });
    expect(r.branches.map((b) => b.branch.id).sort()).toEqual([ids.branch, ids.otherBranch].sort());

    const main = branchIn(r, ids.branch);
    // RM300 card on the 10th; RM200 debit voided and taken again by card on the 11th, RM50 refunded;
    // today the RM100 Deposit, RM150 DuitNow, RM50 debit voided and taken again by card, RM30 refunded
    expect(main.methods).toEqual([
      { method: "duitnow_qr", ...money(250 * RM, 0, 250 * RM, 0, 0) },
      { method: "debit_card", ...money(0, 0, 0, 250 * RM, 0) },
      { method: "credit_card", ...money(550 * RM, 80 * RM, 470 * RM, 0, 250 * RM) },
    ]);
    expect(main.totals).toEqual(money(800 * RM, 80 * RM, 720 * RM, 250 * RM, 250 * RM));
    expect(main.voids).toEqual([
      {
        jobCode: W.p2.code,
        voided: {
          id: W.p2Voided.id,
          paidAt: "2026-12-11T10:00:00+08:00",
          method: "debit_card",
          amountSen: 200 * RM,
          reason: "Wrong card",
          voidedBy: "Staff 1",
          approvedBy: "Staff 2",
        },
        replacement: {
          id: W.p2Again.id,
          paidAt: "2026-12-11T10:10:00+08:00",
          method: "credit_card",
          amountSen: 200 * RM,
          status: "succeeded",
        },
      },
      {
        jobCode: W.t1Job.code,
        voided: {
          id: W.t1Voided.id,
          paidAt: "2026-12-12T09:00:00+08:00",
          method: "debit_card",
          amountSen: 50 * RM,
          reason: "Wrong card",
          voidedBy: "Staff 1",
          approvedBy: "Staff 2",
        },
        replacement: {
          id: W.t1Again.id,
          paidAt: "2026-12-12T09:10:00+08:00",
          method: "credit_card",
          amountSen: 50 * RM,
          status: "succeeded",
        },
      },
    ]);

    const other = branchIn(r, ids.otherBranch);
    expect(other.methods).toEqual([
      { method: "duitnow_qr", ...money(500 * RM, 0, 500 * RM, 0, 0) },
      { method: "credit_card", ...money(400 * RM, 0, 400 * RM, 0, 0) },
    ]);
    expect(other.voids).toEqual([]);
    expect(r.totals).toEqual(money(1700 * RM, 80 * RM, 1620 * RM, 250 * RM, 250 * RM));
    const net = (ms: Json[]) => ms.reduce((sum, m) => sum + Number(m.netSen), 0);
    expect(net(r.methods)).toBe(1620 * RM);
    expect(r.methods.map((m) => m.method)).not.toContain("financing");
    expect(r.noBranch).toEqual({
      methods: [{ method: "bank_transfer", ...money(85_000 * RM, 0, 85_000 * RM, 0, 0) }],
      totals: money(85_000 * RM, 0, 85_000 * RM, 0, 0),
    });
  });

  it("reads past days alone from the rollups, today left out", async () => {
    const r = await read<Reconciled>(`/api/admin/reports/payments?from=2026-12-10&to=2026-12-11`);
    expect(r.live).toBe(false);
    const main = branchIn(r, ids.branch);
    expect(main.methods).toEqual([
      { method: "debit_card", ...money(0, 0, 0, 200 * RM, 0) },
      { method: "credit_card", ...money(500 * RM, 50 * RM, 450 * RM, 0, 200 * RM) },
    ]);
    expect(main.voids.map((v) => (v.voided as { id: string }).id)).toEqual([W.p2Voided.id]);
    expect(branchIn(r, ids.otherBranch).totals).toEqual(money(500 * RM, 0, 500 * RM, 0, 0));
  });

  it("shows a Branch Manager their own Branch only, and nothing with no Branch", async () => {
    const r = await read<Reconciled>(
      `/api/admin/reports/payments?from=2026-12-10&to=2026-12-12&branchId=${ids.branch}`,
      staff.manager,
    );
    expect(r.branches.map((b) => b.branch.id)).toEqual([ids.branch]);
    expect(r.totals).toEqual(money(800 * RM, 80 * RM, 720 * RM, 250 * RM, 250 * RM));
    expect(r.noBranch).toBeNull();
  });
});

type NoShows = {
  live: boolean;
  branches: { branch: { id: string }; noShows: number; depositsKeptSen: number; depositsRefundedSen: number }[];
  totals: Json;
};

describe("No-shows and Deposits kept", () => {
  const counts = (noShows: number, depositsKeptSen: number, depositsRefundedSen: number) => ({
    noShows,
    depositsKeptSen,
    depositsRefundedSen,
  });

  it("counts two no-shows on the 11th, one with its Deposit kept, and one today with its Deposit refunded", async () => {
    const r = await read<NoShows>(`/api/admin/reports/no-shows?from=2026-12-10&to=2026-12-12`);
    expect(r.live).toBe(true);
    expect(branchIn(r, ids.branch)).toMatchObject(counts(2, 100 * RM, 0));
    expect(branchIn(r, ids.otherBranch)).toMatchObject(counts(1, 0, 100 * RM));
    expect(r.totals).toEqual(counts(3, 100 * RM, 100 * RM));

    const past = await read<NoShows>(`/api/admin/reports/no-shows?from=2026-12-10&to=2026-12-11`);
    expect(past.live).toBe(false);
    expect(past.totals).toEqual(counts(2, 100 * RM, 0));
  });

  it("shows a Branch Manager their own Branch only", async () => {
    const r = await read<NoShows>(
      `/api/admin/reports/no-shows?from=2026-12-10&to=2026-12-12&branchId=${ids.branch}`,
      staff.manager,
    );
    expect(r.branches).toEqual([{ branch: expect.objectContaining({ id: ids.branch }), ...counts(2, 100 * RM, 0) }]);
    expect(r.totals).toEqual(counts(2, 100 * RM, 0));
  });
});

const range = "from=2026-12-10&to=2026-12-12";
const branchReports = ["payments", "no-shows"];

describe("who sees the Branch Reports", () => {
  it("refuses a Branch Manager every Branch or another Branch, and Front Desk, Sales and a Detailer outright", async () => {
    for (const name of branchReports) {
      const path = `/api/admin/reports/${name}?${range}`;
      expect((await get(path, staff.manager)).status, name).toBe(403);
      expect((await get(`${path}&branchId=${ids.otherBranch}`, staff.manager)).status, name).toBe(403);
      for (const who of [staff.desk, staff.sales, staff.detailer]) {
        const res = await get(`${path}&branchId=${ids.branch}`, who);
        expect(res.status, name).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
  });

  it("refuses a club session, no session and the wrong site", async () => {
    const member = await makeClubCustomer();
    for (const name of branchReports) {
      const path = `/api/admin/reports/${name}?${range}`;
      expect((await get(path, member)).status, name).toBe(401);
      expect((await get(path, member, "club")).status, name).toBe(403);
      expect((await get(path, {})).status, name).toBe(401);
      expect((await get(path, staff.owner, "club")).status, name).toBe(403);
      expect((await get(path, staff.owner, "root")).status, name).toBe(403);
    }
  });

  it("tells the Owner when there's no such Branch", async () => {
    for (const name of branchReports) {
      const res = await get(`/api/admin/reports/${name}?${range}&branchId=${NO_BRANCH}`, staff.owner);
      expect(res.status, name).toBe(404);
    }
  });

  it("rejects a range the wrong way round, too long, malformed or with unknown fields", async () => {
    for (const name of branchReports) {
      for (const query of [
        "from=2026-12-12&to=2026-12-10",
        "from=2025-12-01&to=2026-12-12",
        "from=2026-12-10",
        "from=2026-12-10&to=tomorrow",
        `${range}&branchId=nope`,
        `${range}&extra=1`,
      ]) {
        const res = await get(`/api/admin/reports/${name}?${query}`, staff.owner);
        expect(res.status, `${name}?${query}`).toBe(400);
        expect(await problemType(res)).toBe("/problems/validation");
      }
    }
  });
});

const company = (id: string, code: string) => expect.objectContaining({ id, code });

describe("WG Club Reports", () => {
  it("shows Points spent across the Companies both ways, worth RM0.05 each", async () => {
    const r = await read<{ live: boolean; flows: Json[] }>(
      `/api/admin/reports/cross-company?from=2026-12-01&to=2026-12-12`,
    );
    expect(r.live).toBe(true);
    expect(r.flows).toEqual([
      {
        from: company(ids.automotives, "wg_automotives"),
        to: company(ids.detailing, "wg_detailing"),
        points: 200,
        sen: 10 * RM,
      },
      {
        from: company(ids.detailing, "wg_detailing"),
        to: company(ids.automotives, "wg_automotives"),
        points: 120,
        sen: 6 * RM,
      },
    ]);
    const past = await read<{ flows: { points: number }[] }>(
      `/api/admin/reports/cross-company?from=2026-12-01&to=2026-12-11`,
    );
    expect(past.flows.map((f) => f.points)).toEqual([200, 0]);
  });

  it("shows the Points issued, spent, expired and clawed back each month", async () => {
    const r = await read(`/api/admin/reports/points-monthly?from=2026-10&to=2026-12`);
    expect(r).toEqual({
      from: "2026-10",
      to: "2026-12",
      asOf: "2026-12-12T12:00:00+08:00",
      live: true,
      months: [
        { month: "2026-10", issued: 0, spent: 0, expired: 0, clawedBack: 0 },
        { month: "2026-11", issued: 500, spent: 0, expired: 100, clawedBack: 0 },
        // 300 earned and 40 given today; 200 spent on the 11th and 120 today
        { month: "2026-12", issued: 340, spent: 320, expired: 0, clawedBack: 50 },
      ],
      totals: { issued: 840, spent: 320, expired: 100, clawedBack: 50 },
    });
    const past = await read<{ live: boolean }>(`/api/admin/reports/points-monthly?from=2026-11&to=2026-11`);
    expect(past.live).toBe(false);
  });

  it("owes each Company's unspent Points, pending ones included, at RM0.05 each", async () => {
    const r = await read(`/api/admin/reports/points-liability`);
    expect(r).toEqual({
      asOf: "2026-12-12T12:00:00+08:00",
      companies: [
        { company: company(ids.automotives, "wg_automotives"), points: 400, sen: 20 * RM },
        { company: company(ids.detailing, "wg_detailing"), points: 1200, sen: 60 * RM },
      ],
      totals: { points: 1600, sen: 80 * RM },
    });
  });

  it("totals the Points Debt outstanding", async () => {
    expect(await read(`/api/admin/reports/points-debt`)).toEqual({
      asOf: "2026-12-12T12:00:00+08:00",
      customers: 2,
      points: 200,
      sen: 10 * RM,
    });
  });

  const groupReports = [
    "cross-company?from=2026-12-01&to=2026-12-12",
    "points-monthly?from=2026-11&to=2026-12",
    "points-liability",
    "points-debt",
  ];

  it("are the Owner's alone", async () => {
    for (const report of groupReports) {
      for (const who of [staff.manager, staff.desk, staff.sales, staff.detailer]) {
        const res = await get(`/api/admin/reports/${report}`, who);
        expect(res.status, report).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
      const member = await makeClubCustomer();
      expect((await get(`/api/admin/reports/${report}`, member)).status, report).toBe(401);
      expect((await get(`/api/admin/reports/${report}`, member, "club")).status, report).toBe(403);
      expect((await get(`/api/admin/reports/${report}`, staff.owner, "club")).status, report).toBe(403);
      expect((await get(`/api/admin/reports/${report}`, staff.owner, "root")).status, report).toBe(403);
    }
  });

  it("rejects a Branch, a bad range and stray fields", async () => {
    for (const query of [
      `cross-company?from=2026-12-01&to=2026-12-12&branchId=${ids.branch}`,
      "cross-company?from=2026-12-12&to=2026-12-01",
      "points-monthly?from=2026-12&to=2026-11",
      "points-monthly?from=2024-12&to=2026-12",
      "points-monthly?from=2026-13&to=2026-12",
      "points-monthly?from=2026-11-01&to=2026-12-12",
      "points-liability?branchId=" + ids.branch,
      "points-debt?from=2026-12-01",
    ]) {
      const res = await get(`/api/admin/reports/${query}`, staff.owner);
      expect(res.status, query).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
  });
});

type AuditEntry = { action: string; actor: { id: string }; branch: { id: string } | null; after: Json };

describe("exports", () => {
  const exported = (path: string, who: Cookie = staff.owner) => get(`/api/admin/reports/${path}`, who);
  const exportsAudited = async () =>
    (await read<{ entries: AuditEntry[] }>(`/api/admin/audit?action=report.export`)).entries;
  const csv = async (res: Response) => {
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    return res.text();
  };
  const branchName = async (id: string) =>
    (await read<{ branch: { name: { en: string } } }>(`/api/admin/reports/takings?branchId=${id}`)).branch.name.en;
  const lines = (...rows: string[]) => rows.map((r) => `${r}\r\n`).join("");

  it("gives the Owner the finished days' payments as CSV in RM, and audits it", async () => {
    const before = (await exportsAudited()).length;
    const res = await exported(`payments/export?from=2026-12-10&to=2026-12-11&branchId=${ids.branch}`);
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="wg-payments-2026-12-10-to-2026-12-11.csv"',
    );
    const main = await branchName(ids.branch);
    expect(await csv(res)).toBe(
      lines(
        "branch,method,paid_rm,refunded_rm,net_rm,voided_rm,replacement_rm",
        `${main},debit_card,0.00,0.00,0.00,200.00,0.00`,
        `${main},credit_card,500.00,50.00,450.00,0.00,200.00`,
      ),
    );

    const [entry, ...older] = await exportsAudited();
    expect(older).toHaveLength(before);
    expect(entry).toMatchObject({
      action: "report.export",
      actor: { id: staff.owner.id },
      branch: { id: ids.branch },
      after: { report: "payments", from: "2026-12-10", to: "2026-12-11", branchId: ids.branch, rows: 2 },
    });
  });

  it("puts every Branch and the money with no Branch in one file when no Branch is picked", async () => {
    const body = await csv(await exported(`payments/export?from=2026-12-11&to=2026-12-11`));
    const [header, ...rows] = body.split("\r\n").filter(Boolean);
    expect(header).toBe("branch,method,paid_rm,refunded_rm,net_rm,voided_rm,replacement_rm");
    expect(rows.sort()).toEqual(
      [
        `${await branchName(ids.branch)},debit_card,0.00,0.00,0.00,200.00,0.00`,
        `${await branchName(ids.branch)},credit_card,200.00,50.00,150.00,0.00,200.00`,
        `${await branchName(ids.otherBranch)},duitnow_qr,500.00,0.00,500.00,0.00,0.00`,
        "No Branch,bank_transfer,85000.00,0.00,85000.00,0.00,0.00",
      ].sort(),
    );
  });

  it("exports no-shows, cross-company Points and Points by month too", async () => {
    expect(await csv(await exported(`no-shows/export?from=2026-12-10&to=2026-12-11&branchId=${ids.branch}`))).toBe(
      lines("branch,no_shows,deposits_kept_rm,deposits_refunded_rm", `${await branchName(ids.branch)},2,100.00,0.00`),
    );
    expect(await csv(await exported(`cross-company/export?from=2026-12-01&to=2026-12-11`))).toBe(
      lines("from,to,points,value_rm", "wg_automotives,wg_detailing,200,10.00", "wg_detailing,wg_automotives,0,0.00"),
    );
    expect(await csv(await exported(`points-monthly/export?from=2026-10&to=2026-11`))).toBe(
      lines("month,issued,spent,expired,clawed_back", "2026-10,0,0,0,0", "2026-11,500,0,100,0"),
    );
    const latest = (await exportsAudited()).slice(0, 3).map((e) => e.after.report);
    expect(latest).toEqual(["points-monthly", "cross-company", "no-shows"]);
  });

  it("won't export a range that reaches today, which isn't rolled up yet", async () => {
    const before = (await exportsAudited()).length;
    for (const path of [
      "payments/export?from=2026-12-10&to=2026-12-12",
      "no-shows/export?from=2026-12-12&to=2026-12-20",
      "cross-company/export?from=2026-12-01&to=2026-12-12",
      "points-monthly/export?from=2026-11&to=2026-12",
    ]) {
      const res = await exported(path);
      expect(res.status, path).toBe(422);
      expect(await problemType(res)).toBe("/problems/not-rolled-up");
    }
    expect(await exportsAudited()).toHaveLength(before);
  });

  it("is the Owner's alone, and refuses the wrong site and bad input", async () => {
    const before = (await exportsAudited()).length;
    const past = `from=2026-12-10&to=2026-12-11&branchId=${ids.branch}`;
    for (const who of [staff.manager, staff.desk, staff.sales, staff.detailer]) {
      const res = await exported(`payments/export?${past}`, who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    const member = await makeClubCustomer();
    expect((await exported(`payments/export?${past}`, member)).status).toBe(401);
    expect((await get(`/api/admin/reports/payments/export?${past}`, member, "club")).status).toBe(403);
    expect((await get(`/api/admin/reports/payments/export?${past}`, staff.owner, "club")).status).toBe(403);
    expect((await get(`/api/admin/reports/payments/export?${past}`, staff.owner, "root")).status).toBe(403);
    expect((await exported(`payments/export?from=2026-12-10&to=2026-12-11&branchId=${NO_BRANCH}`)).status).toBe(404);
    for (const path of [
      "payments/export?from=2026-12-11&to=2026-12-10",
      "payments/export?from=2026-12-10&to=2026-12-11&extra=1",
      "cross-company/export?from=2026-12-01&to=2026-12-11&branchId=" + ids.branch,
      "points-monthly/export?from=2026-11",
    ]) {
      expect((await exported(path)).status, path).toBe(400);
    }
    expect(await exportsAudited()).toHaveLength(before);
  });
});

// last, as it changes a day the Reports above have already read
describe("a void after its day is rolled up", () => {
  it("comes off that day's rolled-up takings, in the Report, its export and the dashboard", async () => {
    // paid on the 11th and rolled up overnight, voided at noon today
    await voidPayment(W.p3Paid.id, staff.owner, staff.owner);
    const day = `from=2026-12-11&to=2026-12-11&branchId=${ids.otherBranch}`;

    const r = await read<Reconciled>(`/api/admin/reports/payments?${day}`);
    expect(r.live).toBe(false);
    expect(r.branches[0]!.methods).toEqual([{ method: "duitnow_qr", ...money(0, 0, 0, 500 * RM, 0) }]);
    expect(r.branches[0]!.voids.map((v) => (v.voided as { id: string }).id)).toEqual([W.p3Paid.id]);

    const res = await get(`/api/admin/reports/payments/export?${day}`, staff.owner);
    expect(res.status).toBe(200);
    const takings = await read<{ branch: { name: { en: string } } }>(
      `/api/admin/reports/takings?branchId=${ids.otherBranch}`,
    );
    expect(await res.text()).toBe(
      "branch,method,paid_rm,refunded_rm,net_rm,voided_rm,replacement_rm\r\n" +
        `${takings.branch.name.en},duitnow_qr,0.00,0.00,0.00,500.00,0.00\r\n`,
    );

    const dashboard = await read<{ yesterday: { branches: { branchId: string; takings: Json[] }[] } }>(
      "/api/admin/dashboard",
    );
    expect(dashboard.yesterday.branches.find((b) => b.branchId === ids.otherBranch)!.takings).toEqual([
      { method: "duitnow_qr", sen: 0, paidSen: 0, refundedSen: 0, voidedSen: 500 * RM, replacementSen: 0 },
    ]);

    // the rest of the day is as it was
    const main = await read<Reconciled>(
      `/api/admin/reports/payments?from=2026-12-11&to=2026-12-11&branchId=${ids.branch}`,
    );
    expect(main.totals).toEqual(money(200 * RM, 50 * RM, 150 * RM, 200 * RM, 200 * RM));
  });
});
