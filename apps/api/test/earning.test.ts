import { and, eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubPoints, ClubTier, DevInboxPage } from "@wg/contract";
import { dueJobs } from "../src/bootstrap.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { makeStaff, signInStaff } from "./auth-support.js";
import { billingWorld, myt, problemType } from "./billing.js";
import type { ClubCustomer, Language } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { SCHEDULER_KEY } from "./support.js";

const pg = useDb();
const bucket = memoryStorage();
const t = gatedApp(pg, (d) => ({ runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage })) }));
const { ids, staff, ownManager, makeClubCustomer, makeJob, giveLots, goldPolishAndCoating, lockedRace } = billingWorld(
  pg,
  t,
);

type Cookie = { cookie?: string | undefined };
type Points = z.infer<typeof ClubPoints>;
type Tier = z.infer<typeof ClubTier>;
type Site = "root" | "club" | "admin";
const json = async <T>(res: Response) => (await res.json()) as T;

const pointsOf = async (who: Cookie) => {
  const res = await t.get("club", "/api/club/points", { cookie: who.cookie });
  expect(res.status).toBe(200);
  return json<Points>(res);
};
const tierOf = async (who: Cookie) => {
  const res = await t.get("club", "/api/club/tier", { cookie: who.cookie });
  expect(res.status).toBe(200);
  return json<Tier>(res);
};
const collect = (id: string, who: Cookie = staff.desk) =>
  t.post("admin", `/api/admin/jobs/${id}/collect`, { cookie: who.cookie });
const inbox = async (customerId: string) => {
  const res = await t.get("root", `/api/demo/dev-inbox?customerId=${customerId}`);
  expect(res.status).toBe(200);
  return (await json<z.infer<typeof DevInboxPage>>(res)).messages;
};
const clockTo = async (local: string) => {
  const res = await t.post("admin", "/api/demo/clock", { body: { setTo: myt(local) } });
  expect(res.status).toBe(200);
};

const runDue = () => t.post("root", "/api/internal/run-due", { headers: { authorization: `Bearer ${SCHEDULER_KEY}` } });

// what a Refund Request does to the Job's Lot and the cached Pending, until it's decided
async function freeze(jobId: string, customerId: string, status: "frozen" | "pending") {
  const [lot] = await pg.db.update(s.pointsLot).set({ status }).where(eq(s.pointsLot.jobId, jobId)).returning();
  const delta = status === "frozen" ? -lot!.remaining : lot!.remaining;
  await pg.db
    .update(s.customer)
    .set({ pointsPending: sql`${s.customer.pointsPending} + ${delta}` })
    .where(eq(s.customer.id, customerId));
}

// he spends the Points and pays what's left online, on top of the RM100 Deposit
async function payOnline(jobId: string, m: ClubCustomer, points = 2000) {
  const started = await t.post("club", `/api/club/jobs/${jobId}/checkout`, { cookie: m.cookie, body: { points } });
  expect(started.status).toBe(201);
  const { id } = await json<{ id: string }>(started);
  const paid = await t.post("club", `/api/club/checkouts/${id}/simulate`, {
    cookie: m.cookie,
    body: { method: "duitnow_qr", outcome: "success" },
  });
  expect(paid.status).toBe(200);
}

// everything left, in one DuitNow QR payment at the counter
async function payAtCounter(jobId: string) {
  const bill = await t.get("admin", `/api/admin/jobs/${jobId}/bill`, { cookie: staff.desk.cookie });
  const due = (await json<{ bill: { amountDueSen: number } }>(bill)).bill.amountDueSen;
  const res = await t.post("admin", `/api/admin/jobs/${jobId}/counter-checkout`, {
    cookie: staff.desk.cookie,
    body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: due }] },
  });
  expect(res.status).toBe(201);
}

// a Ready Fine Polish + Ceramic Coating, RM1,050 with RM100 already paid, settled at the counter
async function collectedSilverJob(m: ClubCustomer) {
  const job = await makeJob({ customerId: m.customerId, step: "ready" });
  await payAtCounter(job.id);
  expect((await collect(job.id)).status).toBe(200);
  return job;
}

// Ahmad's start: Gold, 9,140 Qualifying, 3,460 to spend
async function ahmadLike(language: Language = "en") {
  const m = await makeClubCustomer(language, "gold");
  await giveLots(m.customerId, [
    { points: 5680, expires: "2028-09-01" },
    { points: 2460, expires: "2028-06-01" },
    { points: 1000, expires: "2028-01-15" },
  ]);
  await pg.db
    .update(s.customer)
    .set({ pointsBalance: 3460, qualifyingPoints12m: 9140 })
    .where(eq(s.customer.id, m.customerId));
  // the 5,680 went on earlier visits
  await pg.db
    .update(s.pointsLot)
    .set({ remaining: 0, status: "closed" })
    .where(and(eq(s.pointsLot.customerId, m.customerId), eq(s.pointsLot.amount, 5680)));
  return m;
}

async function referred(referrer: ClubCustomer, newcomer: ClubCustomer) {
  const [row] = await pg.db
    .insert(s.referral)
    .values({
      referrerCustomerId: referrer.customerId,
      newCustomerId: newcomer.customerId,
      capturedVia: "code_at_signup",
      status: "waiting_first_job",
    })
    .returning();
  return row!;
}

describe("collecting earns Points", () => {
  it("gives floor(money paid × the Tier multiplier), Pending for 7 days, never on the Points spent", async () => {
    const { m, job } = await goldPolishAndCoating();
    await payOnline(job.id, m);
    expect((await collect(job.id)).status).toBe(200);

    const points = await pointsOf(m);
    expect(points).toMatchObject({
      balance: 1460,
      spendable: 1460,
      pendingTotal: 1121,
      pending: [{ points: 1121, availableAt: myt("2026-12-19 08:00") }],
      onHold: 0,
      frozen: 0,
      debt: 0,
    });
    expect(points.movements.map((m) => [m.type, m.category, m.points, m.company.name])).toEqual([
      ["earn", "job_payment", 1121, "WG Detailing"],
      ["spend", "detailing_checkout", -2000, "WG Detailing"],
    ]);
    expect(points.movements[0]!.label).toBe("Earned on a detailing job");
  });

  it("earns ×1 at Silver on everything paid, and tells the Customer in their own language", async () => {
    const m = await makeClubCustomer("zh-CN");
    const job = await collectedSilverJob(m);
    expect(await pointsOf(m)).toMatchObject({ balance: 0, pendingTotal: 1050, language: "zh-CN" });
    const earned = (await inbox(m.customerId)).filter((x) => x.event === "points.earned");
    expect(earned).toEqual([expect.objectContaining({ channel: "whatsapp", language: "zh-CN", toAddress: m.phone })]);
    expect(earned[0]!.body).toBe(`您的工单 ${job.code} 获得 1,050 WG Club 积分，可于 19/12/2026 08:00 起使用。`);
    expect((await pointsOf(m)).movements[0]!.label).toBe("美容服务所得");
  });

  it("moves a Customer up the moment their Qualifying Points cross the next threshold", async () => {
    const m = await ahmadLike("ms");
    const job = await makeJob({ customerId: m.customerId, step: "ready" });
    await payOnline(job.id, m);
    expect((await collect(job.id)).status).toBe(200);

    const tier = await tierOf(m);
    expect(tier).toMatchObject({
      tier: "platinum",
      qualifying: 10261,
      heldUntil: null,
      next: { tier: "black", threshold: 30000, needed: 19739 },
      moment: { fromTier: "gold", toTier: "platinum" },
      history: [{ fromTier: "gold", toTier: "platinum", reason: "qualifying_up" }],
    });
    expect(tier.tiers).toEqual([
      { tier: "silver", threshold: 0, discountPct: 0, multiplier: 1 },
      { tier: "gold", threshold: 3000, discountPct: 5, multiplier: 1.25 },
      { tier: "platinum", threshold: 10000, discountPct: 10, multiplier: 1.5 },
      { tier: "black", threshold: 30000, discountPct: 15, multiplier: 2 },
    ]);
    const sent = (await inbox(m.customerId)).filter((x) => ["points.earned", "tier.change"].includes(x.event));
    expect(sent.map((x) => [x.event, x.language])).toEqual([
      ["tier.change", "ms"],
      ["points.earned", "ms"],
    ]);
    expect(sent[0]!.body).toBe(
      "Tahniah, anda kini WG Club Platinum! Nikmati diskaun 10% untuk detailing dan 1.5× Mata.",
    );

    const seen = await t.post("club", "/api/club/tier/seen", { cookie: m.cookie });
    expect(seen.status).toBe(200);
    expect(await json<Tier>(seen)).toMatchObject({ tier: "platinum", moment: null });
    expect((await tierOf(m)).moment).toBeNull();
  });

  it("repays Points Debt first, through a Debt Repayment movement", async () => {
    const small = await makeClubCustomer();
    await pg.db.update(s.customer).set({ pointsBalance: -500 }).where(eq(s.customer.id, small.customerId));
    await collectedSilverJob(small);
    const after = await pointsOf(small);
    expect(after).toMatchObject({ balance: 0, debt: 0, pendingTotal: 550, spendable: 0 });
    expect(after.pending).toEqual([{ points: 550, availableAt: myt("2026-12-19 08:00") }]);
    expect(after.movements.map((m) => [m.type, m.points, m.balanceAfter])).toEqual([
      ["debt_repayment", -500, 0],
      ["earn", 1050, -500],
    ]);
    expect(after.movements[0]!.label).toBe("Used to repay Points Debt");

    const deep = await makeClubCustomer();
    await pg.db.update(s.customer).set({ pointsBalance: -2000 }).where(eq(s.customer.id, deep.customerId));
    await collectedSilverJob(deep);
    expect(await pointsOf(deep)).toMatchObject({ balance: -950, debt: 950, pendingTotal: 0, pending: [] });
    // the Points still count toward Tier
    expect((await tierOf(deep)).qualifying).toBe(1050);
  });

  it("earns once when two collections race", { timeout: 20_000 }, async () => {
    const { m, job } = await goldPolishAndCoating();
    await payOnline(job.id, m);
    const results = await lockedRace(job.id, [() => collect(job.id), () => collect(job.id, staff.manager)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const points = await pointsOf(m);
    expect(points.pendingTotal).toBe(1121);
    expect(points.movements.filter((x) => x.type === "earn")).toHaveLength(1);
    expect((await inbox(m.customerId)).filter((x) => x.event === "points.earned")).toHaveLength(1);
  });

  it("earns nothing when the collection is refused", async () => {
    const { m, job } = await goldPolishAndCoating();
    await payOnline(job.id, m);
    const own = await makeJob({ customerId: ownManager.customerId, step: "ready" });
    await payAtCounter(own.id);
    const refused: [string, Cookie, string][] = [
      ["the Detailer", staff.detailer, job.id],
      ["Sales", staff.sales, job.id],
      ["another Branch's Manager", staff.otherManager, job.id],
      ["a Manager whose own Customer it is", ownManager, own.id],
    ];
    for (const [who, actor, id] of refused) expect((await collect(id, actor)).status, who).toBe(403);
    expect((await t.post("club", `/api/admin/jobs/${job.id}/collect`, { cookie: staff.desk.cookie })).status).toBe(403);
    expect(await pointsOf(m)).toMatchObject({ pendingTotal: 0, pending: [] });
    const ownPoints = await pg.db.select().from(s.pointsLot).where(eq(s.pointsLot.customerId, ownManager.customerId));
    expect(ownPoints).toEqual([]);
  });
});

describe("Referral rewards", () => {
  it("gives both sides 300 Pending Points when the new Customer's first Job is Collected, once", async () => {
    const friend = await makeClubCustomer();
    const newcomer = await makeClubCustomer("ms");
    await referred(friend, newcomer);
    await collectedSilverJob(newcomer);

    expect((await pointsOf(newcomer)).pending).toEqual([{ points: 1350, availableAt: myt("2026-12-19 08:00") }]);
    expect((await pointsOf(friend)).pending).toEqual([{ points: 300, availableAt: myt("2026-12-19 08:00") }]);
    expect((await pointsOf(friend)).movements.map((m) => [m.category, m.points])).toEqual([["referral_referrer", 300]]);
    expect((await tierOf(friend)).qualifying).toBe(300);
    expect((await inbox(friend.customerId)).map((x) => x.event)).toContain("points.earned");

    // a second Job is no longer a first one
    await collectedSilverJob(newcomer);
    expect((await pointsOf(friend)).pendingTotal).toBe(300);
    expect((await pointsOf(newcomer)).pendingTotal).toBe(2400);
  });
});

describe("the Points and Tier reads", () => {
  const reads = ["/api/club/points", "/api/club/tier"];

  it("show a Member only their own", async () => {
    const { m, job } = await goldPolishAndCoating();
    await payOnline(job.id, m);
    expect((await collect(job.id)).status).toBe(200);
    const other = await makeClubCustomer();
    expect(await pointsOf(other)).toMatchObject({ balance: 0, pendingTotal: 0, movements: [] });
    expect(await tierOf(other)).toMatchObject({ tier: "silver", qualifying: 0, moment: null, history: [] });
  });

  it("refuse no session, a Staff session, even one linked to a Customer, and the other sites", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const ownerCookie = await signInStaff(t, owner.email!);
    const m = await makeClubCustomer();
    for (const path of reads) {
      expect((await t.get("club", path)).status, path).toBe(401);
      expect((await t.get("club", path, { cookie: ownerCookie })).status, path).toBe(401);
      expect((await t.get("club", path, { cookie: ownManager.cookie })).status, path).toBe(401);
      for (const site of ["admin", "root"] as Site[]) {
        expect((await t.get(site, path, { cookie: m.cookie })).status, `${site} ${path}`).toBe(403);
      }
    }
    expect((await t.post("club", "/api/club/tier/seen")).status).toBe(401);
    expect((await t.post("club", "/api/club/tier/seen", { cookie: ownManager.cookie })).status).toBe(401);
    expect((await t.post("admin", "/api/club/tier/seen", { cookie: m.cookie })).status).toBe(403);
    const noOrigin = await t.post("club", "/api/club/tier/seen", {
      cookie: m.cookie,
      headers: { origin: "https://evil.test" },
    });
    expect(noOrigin.status).toBe(403);
  });

  it("reject unknown query fields", async () => {
    const m = await makeClubCustomer();
    for (const path of [...reads.map((p) => `${p}?customerId=${ids.branch}`)]) {
      const res = await t.get("club", path, { cookie: m.cookie });
      expect(res.status, path).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    const res = await t.post("club", `/api/club/tier/seen?customerId=${ids.branch}`, { cookie: m.cookie });
    expect(res.status).toBe(400);
  });
});

// from here the Demo Clock moves forward
describe("Pending Points on the Demo Clock", () => {
  it("become spendable after the lock, and a Referral waits for the new Customer's first Job Lot", async () => {
    const { m, job } = await goldPolishAndCoating();
    await payOnline(job.id, m);
    expect((await collect(job.id)).status).toBe(200);
    const friend = await makeClubCustomer();
    const newcomer = await makeClubCustomer();
    await referred(friend, newcomer);
    const first = await collectedSilverJob(newcomer);
    // a Refund Request on it freezes the Job's Lot
    await freeze(first.id, newcomer.customerId, "frozen");

    await clockTo("2026-12-19 07:59");
    expect(await pointsOf(m)).toMatchObject({ spendable: 1460, pendingTotal: 1121 });
    await clockTo("2026-12-19 08:00");
    expect(await pointsOf(m)).toMatchObject({ balance: 2581, spendable: 2581, pendingTotal: 0, pending: [] });
    expect(await pointsOf(friend)).toMatchObject({ spendable: 0, pendingTotal: 300 });
    expect(await pointsOf(newcomer)).toMatchObject({ spendable: 0, pendingTotal: 300, frozen: 1050 });

    // rejected: back to Pending, and it unlocks on the next run with the Referral Lots behind it
    await freeze(first.id, newcomer.customerId, "pending");
    expect((await runDue()).status).toBe(200);
    expect(await pointsOf(newcomer)).toMatchObject({ spendable: 1350, pendingTotal: 0 });
    expect(await pointsOf(friend)).toMatchObject({ spendable: 300, pendingTotal: 0 });
    // running again moves nothing twice
    expect((await runDue()).status).toBe(200);
    expect(await pointsOf(m)).toMatchObject({ balance: 2581 });
    expect(await pointsOf(newcomer)).toMatchObject({ balance: 1350 });
  });
});
