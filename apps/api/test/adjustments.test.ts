import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AdjustmentView } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json, makeStaff, MINUTE, overHttp, PASSWORD, signInStaff } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, NOW, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { makeCustomer } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
const { ids, staff, ownManager, makeClubCustomer, giveLots, lockedRace } = billingWorld(pg, t);
const { pointsOf, tierOf } = overHttp(t);

type Json = Record<string, unknown>;
type Adjustment = z.infer<typeof AdjustmentView>;

const raise = (body: Json, who: Cookie = staff.manager) =>
  t.post("admin", "/api/admin/adjustments", { cookie: who.cookie, body });
const decide = (id: string, body: Json, who: Cookie = staff.owner) =>
  t.post("admin", `/api/admin/adjustments/${id}/decide`, { cookie: who.cookie, body });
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

const queue = async (who: Cookie, query = "") => {
  const res = await t.get("admin", `/api/admin/adjustments?${query}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ adjustments: Adjustment[] }>(res)).adjustments;
};

const compensation = (customerId: string, points: number, extra: Json = {}) => ({
  customerId,
  points,
  category: "compensation",
  reason: "Missed a panel, customer came back",
  ...extra,
});

describe("raising an adjustment", () => {
  it("applies a Branch Manager's 500 or less at once, and it shows in the Customer's Points", async () => {
    const m = await makeClubCustomer();
    const res = await raise(compensation(m.customerId, 500));
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ points: 500, status: "applied", category: "compensation" });

    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 500, spendable: 500 });
    expect(points.movements.map((x) => [x.type, x.category, x.points, x.label])).toEqual([
      ["adjust", "compensation", 500, "Compensation"],
    ]);
  });

  it("makes a Branch Manager's larger one wait for the Owner, moving nothing yet", async () => {
    const m = await makeClubCustomer();
    const res = await raise(compensation(m.customerId, 501));
    expect(res.status).toBe(201);
    const raised = await json<Adjustment>(res);
    expect(raised).toMatchObject({
      status: "pending",
      decidedBy: null,
      decidedAt: null,
      canApprove: false,
      canReject: false,
    });
    expect(await pointsOf(m)).toMatchObject({ balance: 0, movements: [] });

    const waiting = (await queue(staff.owner)).find((a) => a.id === raised.id);
    expect(waiting).toMatchObject({
      customer: { id: m.customerId, name: expect.any(String) },
      points: 501,
      category: "compensation",
      reason: "Missed a panel, customer came back",
      qualifying: false,
      status: "pending",
      requester: { id: staff.manager.id, name: expect.stringMatching(/^Staff \d+$/) },
      branch: { id: ids.branch, name: { en: expect.stringMatching(/^Branch \d+$/) } },
      canApprove: true,
      canReject: true,
    });
  });
});

describe("the Owner deciding", () => {
  it("approves with their password: the Adjust movement, and it shows in the Customer's Points", async () => {
    const m = await makeClubCustomer();
    const raised = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    const res = await decide(raised.id, { decision: "approve", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      status: "applied",
      decidedBy: { id: staff.owner.id },
      decidedAt: expect.any(String),
      canApprove: false,
      canReject: false,
    });

    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 800, spendable: 800 });
    expect(points.movements.map((x) => [x.type, x.category, x.points, x.balanceAfter])).toEqual([
      ["adjust", "compensation", 800, 800],
    ]);
  });

  it("refuses an approval without the right password, and the request keeps waiting", async () => {
    const m = await makeClubCustomer();
    const raised = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    const wrong = await decide(raised.id, { decision: "approve", password: "cccccccccccc" });
    expect(wrong.status).toBe(403);
    expect(await problemType(wrong)).toBe("/problems/wrong-password");
    expect((await decide(raised.id, { decision: "approve" })).status).toBe(400);

    expect(await pointsOf(m)).toMatchObject({ balance: 0, movements: [] });
    expect((await queue(staff.owner)).find((a) => a.id === raised.id)).toMatchObject({ status: "pending" });
  });

  it("rejects, keeping the request in the list, with nothing moved", async () => {
    const m = await makeClubCustomer();
    const raised = await json<Adjustment>(await raise(compensation(m.customerId, -600)));
    const res = await decide(raised.id, { decision: "reject", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "rejected", decidedBy: { id: staff.owner.id } });
    expect(await pointsOf(m)).toMatchObject({ balance: 0, movements: [] });
    expect((await queue(staff.owner, "status=rejected")).map((a) => a.id)).toContain(raised.id);
  });

  it("can't decide a request twice", async () => {
    const m = await makeClubCustomer();
    const raised = await json<Adjustment>(await raise(compensation(m.customerId, 700)));
    expect((await decide(raised.id, { decision: "reject", password: PASSWORD })).status).toBe(200);
    const again = await decide(raised.id, { decision: "approve", password: PASSWORD });
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/request-closed");
    expect(await pointsOf(m)).toMatchObject({ balance: 0 });
  });

  it("applies once when two approvals race", { timeout: 20_000 }, async () => {
    const m = await makeClubCustomer();
    const raised = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    const approve = () => decide(raised.id, { decision: "approve", password: PASSWORD });
    const results = await lockedRace(m.customerId, [approve, approve], "customer");
    expect(results.map((r) => r.status)).toEqual([200, 409]);
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 800 });
    expect(points.movements).toHaveLength(1);
  });

  it("counts the Points toward Tier when the Owner marks them Qualifying, and moves the Tier up", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 2400, expires: "2028-01-15" }]);
    const raised = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    const res = await decide(raised.id, { decision: "approve", password: PASSWORD, qualifying: true });
    expect(await json(res)).toMatchObject({ qualifying: true });
    expect(await tierOf(m)).toMatchObject({
      tier: "gold",
      qualifying: 3200,
      history: [{ fromTier: "silver", toTier: "gold", reason: "qualifying_up" }],
    });

    const plain = await makeClubCustomer();
    await raise(compensation(plain.customerId, 300));
    expect(await tierOf(plain)).toMatchObject({ tier: "silver", qualifying: 0 });
  });
});

describe("the Owner's own adjustment", () => {
  it("applies over 500 straight away once they re-enter their password", async () => {
    const m = await makeClubCustomer();
    const res = await raise(compensation(m.customerId, 1200, { password: PASSWORD, qualifying: true }), staff.owner);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ status: "applied", qualifying: true, requester: { id: staff.owner.id } });
    expect(await pointsOf(m)).toMatchObject({ balance: 1200 });
    expect(await tierOf(m)).toMatchObject({ qualifying: 1200 });
  });

  it("is refused over 500 without the password, or with a wrong one", async () => {
    const m = await makeClubCustomer();
    const none = await raise(compensation(m.customerId, 501), staff.owner);
    expect(none.status).toBe(403);
    expect(await problemType(none)).toBe("/problems/reauth-required");
    const wrong = await raise(compensation(m.customerId, -501, { password: "cccccccccccc" }), staff.owner);
    expect(wrong.status).toBe(403);
    expect(await problemType(wrong)).toBe("/problems/wrong-password");
    expect(await pointsOf(m)).toMatchObject({ balance: 0, movements: [] });
  });

  it("needs no password at 500 or less", async () => {
    const m = await makeClubCustomer();
    expect((await raise(compensation(m.customerId, 500), staff.owner)).status).toBe(201);
    expect(await pointsOf(m)).toMatchObject({ balance: 500 });
  });

  it("counts a password re-entered in the last 5 minutes", async () => {
    const m = await makeClubCustomer();
    const reauth = await t.post("admin", "/api/admin/auth/reauth", {
      cookie: staff.owner.cookie,
      body: { password: PASSWORD },
    });
    expect(reauth.status).toBe(204);
    expect((await raise(compensation(m.customerId, 600), staff.owner)).status).toBe(201);

    t.advance(5 * MINUTE + 1000);
    const late = await raise(compensation(m.customerId, 700), staff.owner);
    expect(late.status).toBe(403);
    expect(await problemType(late)).toBe("/problems/reauth-required");
    expect(await pointsOf(m)).toMatchObject({ balance: 600 });
  });
});

describe("taking Points away", () => {
  it("draws from the Lots that expire soonest", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [
      { points: 400, expires: "2028-06-01" },
      { points: 300, expires: "2027-01-05" },
    ]);
    expect((await pointsOf(m)).expiringSoon).toEqual([{ points: 300, expiresAt: myt("2027-01-05 12:00") }]);
    const res = await raise({ ...compensation(m.customerId, -350), category: "correction" });
    expect(res.status).toBe(201);
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 350, spendable: 350, expiringSoon: [] });
    expect(points.movements.map((x) => [x.type, x.category, x.points, x.balanceAfter])).toEqual([
      ["adjust", "correction", -350, 350],
    ]);
  });

  it("refuses to take more than the Customer has to spend", async () => {
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 200, expires: "2028-06-01" }]);
    const res = await raise({ ...compensation(m.customerId, -201), category: "correction" });
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/not-enough-points");
    expect(await pointsOf(m)).toMatchObject({ balance: 200, movements: [] });
    expect((await queue(staff.manager)).map((a) => a.customer.id)).not.toContain(m.customerId);
  });

  it("repays Points Debt first when adding Points, and audits the repayment", async () => {
    const m = await makeClubCustomer();
    await clawedIntoDebt(m.customerId, 100);
    await raise(compensation(m.customerId, 300));
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 200, spendable: 200, debt: 0 });
    expect(points.movements.map((x) => [x.type, x.points, x.balanceAfter])).toEqual([
      ["debt_repayment", -100, 200],
      ["adjust", 300, 200],
      ["clawback", -100, -100],
    ]);

    const res = await t.get("admin", `/api/admin/audit?action=points.debt_repay&customerId=${m.customerId}`, {
      cookie: staff.owner.cookie,
    });
    expect((await json<{ entries: Json[] }>(res)).entries).toEqual([
      expect.objectContaining({
        actor: expect.objectContaining({ id: staff.manager.id }),
        before: { balance: -100 },
        after: { balance: 200, repaid: 100 },
      }),
    ]);
  });
});

describe("the audit trail", () => {
  it("records raising, applying, approving and rejecting, with who asked and who decided", async () => {
    const m = await makeClubCustomer();
    await raise(compensation(m.customerId, 200));
    const approved = await json<Adjustment>(await raise(compensation(m.customerId, 900)));
    await decide(approved.id, { decision: "approve", password: PASSWORD });
    const rejected = await json<Adjustment>(await raise(compensation(m.customerId, 1000)));
    await decide(rejected.id, { decision: "reject", password: PASSWORD });

    const res = await t.get("admin", `/api/admin/audit?customerId=${m.customerId}`, { cookie: staff.owner.cookie });
    const entries = (await json<{ entries: Json[] }>(res)).entries;
    const who = (e: Json) => [
      e.action,
      (e.actor as { id: string } | null)?.id,
      (e.approver as { id: string } | null)?.id ?? null,
      (e.after as { points: number }).points,
    ];
    expect(entries.map(who)).toEqual([
      ["points.adjustment_reject", staff.owner.id, null, 1000],
      ["points.adjustment_request", staff.manager.id, null, 1000],
      ["points.adjust", staff.manager.id, staff.owner.id, 900],
      ["points.adjustment_request", staff.manager.id, null, 900],
      ["points.adjust", staff.manager.id, null, 200],
    ]);
    expect(entries.every((e) => e.reason === "Missed a panel, customer came back")).toBe(true);
    expect(entries.every((e) => (e.branch as { id: string }).id === ids.branch)).toBe(true);
  });
});

describe("the queue", () => {
  it("shows a Branch Manager only what their own Branch raised, and the Owner everything", async () => {
    const m = await makeClubCustomer();
    const here = await json<Adjustment>(await raise(compensation(m.customerId, 900)));
    const there = await json<Adjustment>(await raise(compensation(m.customerId, 950), staff.otherManager));

    const mine = (await queue(staff.manager)).map((a) => a.id);
    expect(mine).toContain(here.id);
    expect(mine).not.toContain(there.id);
    const theirs = (await queue(staff.otherManager)).map((a) => a.id);
    expect(theirs).toContain(there.id);
    expect(theirs).not.toContain(here.id);
    expect((await queue(staff.owner)).map((a) => a.id)).toEqual(expect.arrayContaining([here.id, there.id]));
  });

  it("pages newest first", async () => {
    const m = await makeClubCustomer();
    for (const points of [601, 602, 603]) await raise(compensation(m.customerId, points));
    const pending = await queue(staff.owner, "status=pending&limit=100");
    expect(pending.slice(0, 3).map((a) => a.points)).toEqual([603, 602, 601]);
    expect(pending.every((a) => a.status === "pending")).toBe(true);
    const all = pending.map((a) => a.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `status=pending&limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await t.get("admin", `/api/admin/adjustments?${query}`, { cookie: staff.owner.cookie });
      const page = await json<{ adjustments: Adjustment[]; nextCursor: string | null }>(res);
      seen.push(...page.adjustments.map((a) => a.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
  });
});

describe("refusals", () => {
  const ownOwner = {} as { id: string; cookie: string; customerId: string };
  beforeAll(async () => {
    const own = await makeCustomer(pg.db);
    const row = await makeStaff(pg.db, "owner", null, { customerId: own.id, phone: own.phone });
    Object.assign(ownOwner, { id: row.id, customerId: own.id, cookie: await signInStaff(t, row.email!) });
  });

  it("refuses Front Desk, Detailers and Sales anything to do with adjustments", async () => {
    const m = await makeClubCustomer();
    const waiting = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    for (const [who, actor] of [
      ["Front Desk", staff.desk],
      ["a Detailer", staff.detailer],
      ["Sales", staff.sales],
    ] as const) {
      for (const res of [
        await raise(compensation(m.customerId, 100), actor),
        await t.get("admin", "/api/admin/adjustments", { cookie: actor.cookie }),
        await decide(waiting.id, { decision: "approve", password: PASSWORD }, actor),
        // a role that never decides can't learn which ids exist
        await decide(uuid(), { decision: "reject", password: PASSWORD }, actor),
      ]) {
        expect(res.status, who).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
    expect(await pointsOf(m)).toMatchObject({ balance: 0 });
  });

  it("lets only the Owner decide or mark Points Qualifying", async () => {
    const m = await makeClubCustomer();
    const waiting = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    for (const actor of [staff.manager, staff.otherManager]) {
      const res = await decide(waiting.id, { decision: "approve", password: PASSWORD }, actor);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await raise(compensation(m.customerId, 100, { qualifying: true }))).status).toBe(403);
    expect(await pointsOf(m)).toMatchObject({ balance: 0 });
    expect((await queue(staff.manager)).find((a) => a.id === waiting.id)).toMatchObject({
      status: "pending",
      canApprove: false,
      canReject: false,
    });
  });

  it("refuses anyone, the Owner included, their own linked Customer", async () => {
    const managersOwn = await raise(compensation(ownManager.customerId, 100), ownManager);
    expect(managersOwn.status).toBe(403);
    const ownersOwn = await raise(compensation(ownOwner.customerId, 100), ownOwner);
    expect(ownersOwn.status).toBe(403);

    // someone else raises it; the Owner still can't approve it for themselves
    const waiting = await json<Adjustment>(await raise(compensation(ownOwner.customerId, 800)));
    const listed = (await queue(ownOwner)).find((a) => a.id === waiting.id);
    expect(listed).toMatchObject({ canApprove: false, canReject: true });
    const decided = await decide(waiting.id, { decision: "approve", password: PASSWORD }, ownOwner);
    expect(decided.status).toBe(403);
    expect(await problemType(decided)).toBe("/problems/forbidden");
    expect((await queue(staff.owner)).find((a) => a.id === waiting.id)).toMatchObject({
      status: "pending",
      canApprove: true,
      canReject: true,
    });
  });

  it("lets the Owner reject a request for their own linked Customer, which moves nothing", async () => {
    const waiting = await json<Adjustment>(await raise(compensation(ownOwner.customerId, 900)));
    const wrong = await decide(waiting.id, { decision: "reject", password: "cccccccccccc" }, ownOwner);
    expect(wrong.status).toBe(403);
    const res = await decide(waiting.id, { decision: "reject", password: PASSWORD }, ownOwner);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "rejected", decidedBy: { id: ownOwner.id } });
    const audited = await t.get("admin", `/api/admin/audit?customerId=${ownOwner.customerId}&action=points.adjust`, {
      cookie: staff.owner.cookie,
    });
    expect((await json<{ entries: unknown[] }>(audited)).entries).toEqual([]);
  });

  it("is only on the admin site, with an admin session", async () => {
    const m = await makeClubCustomer();
    const waiting = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    const body = compensation(m.customerId, 100);
    const decision = { decision: "approve", password: PASSWORD };
    for (const site of ["club", "root"] as const) {
      expect((await t.post(site, "/api/admin/adjustments", { cookie: staff.owner.cookie, body })).status).toBe(403);
      expect((await t.get(site, "/api/admin/adjustments", { cookie: staff.owner.cookie })).status).toBe(403);
      const path = `/api/admin/adjustments/${waiting.id}/decide`;
      expect((await t.post(site, path, { cookie: staff.owner.cookie, body: decision })).status).toBe(403);
    }
    // a Customer's Member App session means nothing here
    expect((await raise(body, m)).status).toBe(401);
    expect((await t.get("admin", "/api/admin/adjustments", { cookie: m.cookie })).status).toBe(401);
    expect((await decide(waiting.id, decision, m)).status).toBe(401);
    expect((await raise(body, {})).status).toBe(401);
    expect(await pointsOf(m)).toMatchObject({ balance: 0 });
  });

  it("answers 404 for a Customer or request that isn't there", async () => {
    expect((await raise(compensation(uuid(), 100))).status).toBe(404);
    expect((await decide(uuid(), { decision: "approve", password: PASSWORD })).status).toBe(404);
  });

  it("rejects invalid input against the contract", async () => {
    const m = await makeClubCustomer();
    const waiting = await json<Adjustment>(await raise(compensation(m.customerId, 800)));
    for (const body of [
      compensation(m.customerId, 0),
      compensation(m.customerId, 10.5),
      compensation(m.customerId, 2_000_000),
      compensation(m.customerId, 100, { reason: "" }),
      compensation(m.customerId, 100, { reason: "   " }),
      compensation(m.customerId, 100, { category: "birthday" }),
      compensation(m.customerId, 100, { balance: 5000 }),
      compensation("nope", 100),
      { customerId: m.customerId, points: 100, category: "goodwill" },
    ]) {
      const res = await raise(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    for (const body of [
      { decision: "maybe", password: PASSWORD },
      { decision: "approve", password: "" },
      { decision: "approve", password: PASSWORD, points: 900 },
      { decision: "approve", password: PASSWORD, qualifying: "yes" },
    ]) {
      expect((await decide(waiting.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await decide("nope", { decision: "approve", password: PASSWORD })).status).toBe(400);
    for (const query of ["status=open", "limit=0", "cursor=nope", "branchId=x"]) {
      const res = await t.get("admin", `/api/admin/adjustments?${query}`, { cookie: staff.owner.cookie });
      expect(res.status, query).toBe(400);
    }
    expect(await pointsOf(m)).toMatchObject({ balance: 0 });
  });
});
