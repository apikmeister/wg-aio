import { eq, like } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { CustomerProfile, MergePreview, MergeResult } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json, MINUTE, overHttp, PASSWORD, signInByOtp } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, NOW, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { makeCustomer } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
const { ids, staff, ownManager, makeClubCustomer, makeJob, giveLots, giveVoucher, lockedRace } = billingWorld(pg, t);

const { tierOf, pointsOf } = overHttp(t);

type Preview = z.infer<typeof MergePreview>;
type Profile = z.infer<typeof CustomerProfile>;
type Json = Record<string, unknown>;

const merge = (survivorId: string, otherId: string, who: Cookie = staff.manager, extra: Json = {}) =>
  t.post("admin", "/api/admin/customers/merge", {
    cookie: who.cookie,
    body: { survivorId, otherId, password: PASSWORD, confirmed: true, ...extra },
  });
const merged = async (survivorId: string, otherId: string, who: Cookie = staff.manager) => {
  const res = await merge(survivorId, otherId, who);
  expect(res.status).toBe(200);
  return json<z.infer<typeof MergeResult>>(res);
};
const profileOf = async (id: string) => {
  const res = await t.get("admin", `/api/admin/customers/${id}`, { cookie: staff.owner.cookie });
  expect(res.status).toBe(200);
  return json<Profile>(res);
};
const auditOf = async (customerId: string, action: string) => {
  const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, {
    cookie: staff.owner.cookie,
  });
  expect(res.status).toBe(200);
  return (await json<{ entries: Json[] }>(res)).entries;
};
const nothing = { vehicles: 0, bookings: 0, jobs: 0, vouchers: 0, lots: 0, points: 0, pendingPoints: 0, debt: 0 };

const preview = (survivorId: string, otherId: string, who: Cookie = staff.manager) =>
  t.get("admin", `/api/admin/customers/merge-preview?survivorId=${survivorId}&otherId=${otherId}`, {
    cookie: who.cookie,
  });
const previewed = async (survivorId: string, otherId: string, who: Cookie = staff.manager) => {
  const res = await preview(survivorId, otherId, who);
  expect(res.status).toBe(200);
  return json<Preview>(res);
};

// a hold from an online checkout that hasn't run out
async function holdPoints(customerId: string, lotId: string) {
  const [hold] = await pg.db
    .insert(s.pointsHold)
    .values({ customerId, points: 100, expiresAt: new Date(NOW.getTime() + 15 * MINUTE), status: "held" })
    .returning();
  await pg.db.insert(s.pointsHoldLot).values({ holdId: hold!.id, lotId, points: 100 });
}

// a refund clawback, which has no API yet, written to the ledger with the Debt it leaves
async function clawedIntoDebt(customerId: string, points: number) {
  await pg.db.insert(s.pointsMovement).values({
    customerId,
    type: "clawback",
    category: "job_refund",
    points: -points,
    balanceAfter: -points,
    companyId: ids.detailing,
    at: new Date(NOW.getTime() - 60 * MINUTE),
    sourceKey: `test:clawback:${customerId}`,
  });
  await pg.db.update(s.customer).set({ pointsBalance: -points }).where(eq(s.customer.id, customerId));
}

async function openRefund(jobId: string) {
  await pg.db.insert(s.refundRequest).values({
    jobId,
    amountSen: 5000,
    isFull: false,
    reason: "Swirl marks left on the bonnet",
    raisedByLoginId: staff.manager.id,
    status: "open",
  });
}

describe("previewing a merge", () => {
  it("lists what moves from the other record and what happens to the Logins", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    await makeJob({ customerId: other.customerId, step: "collected" });
    await giveLots(other.customerId, [
      { points: 700, expires: "2028-01-03" },
      { points: 300, expires: "2027-06-01" },
      { points: 200, expires: "2028-01-03", status: "pending" },
    ]);
    await giveVoucher(other.customerId, { covers: { valueSen: 2000 } });

    expect(await previewed(kept.customerId, other.customerId)).toEqual({
      survivor: { id: kept.customerId, name: "", phone: `011-•••• ${kept.phone.slice(-4)}`, tier: "silver" },
      other: { id: other.customerId, name: "", phone: `011-•••• ${other.phone.slice(-4)}`, tier: "silver" },
      moves: {
        vehicles: 1,
        bookings: 1,
        jobs: 1,
        vouchers: 1,
        lots: 3,
        points: 1000,
        pendingPoints: 200,
        debt: 0,
        login: "disable_other",
        emailMoves: false,
      },
      blockers: [],
    });
  });

  it("says which Login moves when only the other record has one", async () => {
    const kept = await makeCustomer(pg.db);
    const other = await makeClubCustomer();
    expect((await previewed(kept.id, other.customerId)).moves).toMatchObject({ login: "move_other" });
    expect((await previewed(other.customerId, kept.id)).moves).toMatchObject({ login: "none" });
  });

  it("names the blockers: a hold on the other record, an open Refund Request on either, a record already merged", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    const [lot] = await giveLots(other.customerId, [{ points: 500, expires: "2028-01-03" }]);
    await holdPoints(other.customerId, lot!);
    const job = await makeJob({ customerId: kept.customerId, step: "collected" });
    await openRefund(job.id);
    const p = await previewed(kept.customerId, other.customerId);
    expect(p.blockers).toEqual([
      { reason: "points_on_hold", customerId: other.customerId },
      { reason: "refund_open", customerId: kept.customerId },
    ]);

    // a hold on the record that's kept doesn't block
    expect((await previewed(other.customerId, kept.customerId)).blockers).toEqual([
      { reason: "refund_open", customerId: kept.customerId },
    ]);

    const merged = await makeCustomer(pg.db, { mergedIntoId: kept.customerId });
    const fresh = await makeCustomer(pg.db);
    expect((await previewed(fresh.id, merged.id)).blockers).toEqual([
      { reason: "already_merged", customerId: merged.id },
    ]);
  });
});

describe("merging", () => {
  it("moves the other record's Vehicles, Jobs, Bookings and Vouchers to the record kept, audited with counts", async () => {
    const kept = await makeCustomer(pg.db, { name: "Aminah Kept" });
    const other = await makeCustomer(pg.db, { name: "Aminah" });
    const keptJob = await makeJob({ customerId: kept.id, step: "collected" });
    const otherJob = await makeJob({ customerId: other.id, step: "collected" });
    const voucher = await giveVoucher(other.id, { covers: { valueSen: 2000 } });

    expect(await merged(kept.id, other.id)).toEqual({
      survivorId: kept.id,
      otherId: other.id,
      moved: { ...nothing, vehicles: 1, bookings: 1, jobs: 1, vouchers: 1, login: "none", emailMoves: false },
    });

    const now = await profileOf(kept.id);
    expect(now.garage.map((v) => v.id).sort()).toEqual([keptJob.vehicleId, otherJob.vehicleId].sort());
    expect(now.jobs.map((j) => j.id).sort()).toEqual([keptJob.id, otherJob.id].sort());
    expect(now.vouchers.map((v) => v.id)).toEqual([voucher.id]);
    expect(await profileOf(other.id)).toMatchObject({
      mergedInto: { id: kept.id, name: "Aminah Kept" },
      garage: [],
      jobs: [],
      vouchers: [],
    });
    expect((await previewed(kept.id, other.id)).blockers).toEqual([{ reason: "already_merged", customerId: other.id }]);

    expect(await auditOf(kept.id, "customer.merge")).toEqual([
      expect.objectContaining({
        actor: expect.objectContaining({ id: staff.manager.id }),
        customer: expect.objectContaining({ id: kept.id }),
        target: { type: "customer", id: other.id },
        before: {
          survivor: { ...nothing, vehicles: 1, bookings: 1, jobs: 1 },
          other: { ...nothing, vehicles: 1, bookings: 1, jobs: 1, vouchers: 1 },
        },
        after: { survivor: { ...nothing, vehicles: 2, bookings: 2, jobs: 2, vouchers: 1 }, other: nothing },
      }),
    ]);
  });
});

describe("merging Points", () => {
  it("closes the other record's open Lots and makes them again on the record kept, keeping their expiry", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    await giveLots(kept.customerId, [{ points: 400, expires: "2027-09-01" }]);
    const [detailing, automotives, pending, spent] = await giveLots(other.customerId, [
      { points: 700, expires: "2028-01-03" },
      { points: 300, expires: "2027-06-01", company: ids.automotives },
      { points: 200, expires: "2028-01-03", status: "pending" },
      { points: 500, expires: "2027-12-01" },
    ]);
    // some already spent, one not Qualifying, and one used up
    await pg.db.update(s.pointsLot).set({ remaining: 600 }).where(eq(s.pointsLot.id, detailing!));
    await pg.db.update(s.pointsLot).set({ qualifying: false }).where(eq(s.pointsLot.id, automotives!));
    await pg.db.update(s.pointsLot).set({ remaining: 0, status: "closed" }).where(eq(s.pointsLot.id, spent!));
    await pg.db
      .update(s.customer)
      .set({ pointsBalance: 900, pointsPending: 200 })
      .where(eq(s.customer.id, other.customerId));

    const result = await merged(kept.customerId, other.customerId);
    expect(result.moved).toMatchObject({ lots: 3, points: 900, pendingPoints: 200, debt: 0 });

    const now = await profileOf(kept.customerId);
    expect(now.points).toMatchObject({ balance: 1300, pending: 200, debt: 0 });
    const madeFrom = new Map(now.points.lots.filter((l) => l.originLotId).map((l) => [l.originLotId, l]));
    const detailingCo = { id: ids.detailing, name: "WG Detailing" };
    expect(madeFrom.get(automotives!)).toMatchObject({
      category: "merge_in",
      company: { id: ids.automotives, name: "Wheelersgate Automotives" },
      amount: 300,
      remaining: 300,
      status: "available",
      earnedAt: "2026-01-03T12:00:00+08:00",
      expiresAt: "2027-06-01T12:00:00+08:00",
      qualifying: false,
    });
    expect(madeFrom.get(detailing!)).toMatchObject({
      company: detailingCo,
      amount: 600,
      remaining: 600,
      status: "available",
      expiresAt: "2028-01-03T12:00:00+08:00",
      qualifying: true,
    });
    expect(madeFrom.get(pending!)).toMatchObject({
      amount: 200,
      remaining: 200,
      status: "pending",
      availableAt: "2026-12-19T12:00:00+08:00",
      expiresAt: "2028-01-03T12:00:00+08:00",
    });
    expect(madeFrom.has(spent!)).toBe(false);
    expect(now.points.movements.filter((m) => m.category === "merge_in").map((m) => m.points)).toEqual(
      expect.arrayContaining([300, 600, 200]),
    );

    const gone = await profileOf(other.customerId);
    expect(gone.points).toMatchObject({ balance: 0, pending: 0, debt: 0 });
    expect(gone.points.lots.every((l) => l.remaining === 0 && l.status === "closed")).toBe(true);
    expect(gone.points.movements.map((m) => [m.type, m.category, m.points]).sort()).toEqual([
      ["merge", "merge_out", -200],
      ["merge", "merge_out", -300],
      ["merge", "merge_out", -600],
    ]);
  });

  it("moves Points Debt the same way", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    await clawedIntoDebt(other.customerId, 150);
    expect((await previewed(kept.customerId, other.customerId)).moves).toMatchObject({ debt: 150, lots: 0 });

    expect((await merged(kept.customerId, other.customerId)).moved).toMatchObject({ debt: 150 });
    const now = await profileOf(kept.customerId);
    expect(now.points).toMatchObject({ balance: -150, debt: 150 });
    expect(now.points.movements.map((m) => [m.type, m.category, m.points, m.balanceAfter])).toEqual([
      ["merge", "merge_in", -150, -150],
    ]);
    const gone = await profileOf(other.customerId);
    expect(gone.points).toMatchObject({ balance: 0, debt: 0 });
    expect(gone.points.movements.map((m) => [m.type, m.category, m.points, m.balanceAfter])).toEqual([
      ["merge", "merge_out", 150, 0],
      ["clawback", "job_refund", -150, -150],
    ]);
  });

  it("repays moved Debt from the kept record's spendable Lots, soonest expiry first", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    const [later, sooner] = await giveLots(kept.customerId, [
      { points: 300, expires: "2028-01-03" },
      { points: 200, expires: "2027-06-01" },
    ]);
    await clawedIntoDebt(other.customerId, 250);

    await merged(kept.customerId, other.customerId);
    const club = await pointsOf(kept);
    expect(club).toMatchObject({ balance: 250, spendable: 250, debt: 0 });
    expect(club.movements.map((m) => [m.type, m.category, m.points, m.balanceAfter])).toEqual([
      ["debt_repayment", "debt_repayment", -50, 250],
      ["debt_repayment", "debt_repayment", -200, 250],
      ["merge", "merge_in", -250, 250],
    ]);
    const now = await profileOf(kept.customerId);
    expect(now.points).toMatchObject({ balance: 250, debt: 0 });
    // the profile lists only open Lots, so the closed one is checked where it's kept
    expect(now.points.lots.map((l) => [l.id, l.remaining, l.status])).toEqual([[later, 250, "available"]]);
    expect(await lotState(sooner!)).toEqual({ remaining: 0, status: "closed" });
  });

  it("keeps what the kept record's Lots can't cover as Debt, for later earnings to repay", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    const [lot] = await giveLots(kept.customerId, [{ points: 100, expires: "2028-01-03" }]);
    await clawedIntoDebt(other.customerId, 250);

    await merged(kept.customerId, other.customerId);
    const club = await pointsOf(kept);
    expect(club).toMatchObject({ balance: -150, spendable: 0, debt: 150 });
    const now = await profileOf(kept.customerId);
    expect(now.points).toMatchObject({ balance: -150, debt: 150 });
    expect(now.points.lots).toEqual([]);
    expect(await lotState(lot!)).toEqual({ remaining: 0, status: "closed" });
  });
});

const lotState = async (id: string) =>
  (
    await pg.db
      .select({ remaining: s.pointsLot.remaining, status: s.pointsLot.status })
      .from(s.pointsLot)
      .where(eq(s.pointsLot.id, id))
  )[0];

describe("the Tier after a merge", () => {
  it("counts both records' Qualifying Points, used-up Lots too, and raises the Tier now", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    await giveLots(kept.customerId, [{ points: 1000, expires: "2028-01-03" }]);
    const [, spent] = await giveLots(other.customerId, [
      { points: 1200, expires: "2028-01-03" },
      { points: 1000, expires: "2028-01-03" },
    ]);
    await pg.db.update(s.pointsLot).set({ remaining: 0, status: "closed" }).where(eq(s.pointsLot.id, spent!));
    await pg.db.update(s.customer).set({ pointsBalance: 1200 }).where(eq(s.customer.id, other.customerId));

    await merged(kept.customerId, other.customerId);
    expect((await profileOf(kept.customerId)).tier).toMatchObject({
      tier: "gold",
      qualifying: 3200,
      history: [{ fromTier: "silver", toTier: "gold", reason: "merge", at: "2026-12-12T08:00:00+08:00" }],
    });
    expect(await tierOf(kept)).toMatchObject({ tier: "gold", qualifying: 3200 });
  });

  it("leaves a drop for the monthly check", async () => {
    const kept = await makeClubCustomer("en", "gold");
    const other = await makeClubCustomer();
    await giveLots(other.customerId, [{ points: 100, expires: "2028-01-03" }]);
    await merged(kept.customerId, other.customerId);
    expect((await profileOf(kept.customerId)).tier).toMatchObject({ tier: "gold", qualifying: 100, history: [] });
  });
});

describe("Logins in a merge", () => {
  const stillSignedIn = async (who: Cookie) => (await t.get("club", "/api/club/points", { cookie: who.cookie })).status;
  // the first sign-in's resend wait would hold back a second code for the same phone
  const signInAgain = async (phone: string) => {
    await pg.db.delete(s.rateLimit).where(like(s.rateLimit.bucket, "otp:resend:%"));
    return signInByOtp(t, pg.db, phone);
  };

  it("keeps the kept record's Login, disables the other's and signs it out, moving its email over", async () => {
    const kept = await makeClubCustomer();
    const other = await signInByOtp(t, pg.db);
    await pg.db
      .update(s.login)
      .set({ email: `${other.me.id}@example.test`, emailVerifiedAt: NOW })
      .where(eq(s.login.id, other.me.id));

    expect((await merged(kept.customerId, other.me.customerId!)).moved).toMatchObject({
      login: "disable_other",
      emailMoves: true,
    });
    expect(await stillSignedIn(other)).toBe(401);
    expect(await stillSignedIn(kept)).toBe(200);
    expect((await profileOf(kept.customerId)).login).toEqual({
      status: "active",
      email: `${other.me.id}@example.test`,
      emailVerified: true,
    });
    expect((await profileOf(other.me.customerId!)).login).toEqual({
      status: "disabled",
      email: null,
      emailVerified: false,
    });
  });

  it("leaves the kept Login's own email alone", async () => {
    const kept = await signInByOtp(t, pg.db);
    const other = await signInByOtp(t, pg.db);
    for (const who of [kept, other]) {
      await pg.db
        .update(s.login)
        .set({ email: `${who.me.id}@example.test` })
        .where(eq(s.login.id, who.me.id));
    }
    expect((await merged(kept.me.customerId!, other.me.customerId!)).moved).toMatchObject({ emailMoves: false });
    expect((await profileOf(kept.me.customerId!)).login).toMatchObject({ email: `${kept.me.id}@example.test` });
    expect((await profileOf(other.me.customerId!)).login).toMatchObject({
      status: "disabled",
      email: `${other.me.id}@example.test`,
    });
  });

  it("moves the other record's Login to the kept one when only the other has one, so they can still sign in", async () => {
    const kept = await makeCustomer(pg.db);
    const other = await signInByOtp(t, pg.db);
    expect((await merged(kept.id, other.me.customerId!)).moved).toMatchObject({ login: "move_other" });

    expect((await profileOf(kept.id)).login).toMatchObject({ status: "active" });
    expect((await profileOf(other.me.customerId!)).login).toMatchObject({ status: "unclaimed" });
    // the Login now carries the kept record's phone, so the old session ends and a fresh sign-in lands on it
    expect(await stillSignedIn(other)).toBe(401);
    const again = await signInByOtp(t, pg.db, kept.phone);
    expect(again.me).toMatchObject({ id: other.me.id, customerId: kept.id });
  });

  it("signs the moved Login in with the person's own phone, the other record's", async () => {
    const kept = await makeCustomer(pg.db);
    const other = await signInByOtp(t, pg.db);
    await merged(kept.id, other.me.customerId!);
    const again = await signInAgain(other.phone);
    expect(again.me).toMatchObject({ id: other.me.id, customerId: kept.id });
    expect(await stillSignedIn(again)).toBe(200);
  });

  it("signs the other record's phone in to the kept Login once the other's is disabled", async () => {
    const kept = await signInByOtp(t, pg.db);
    const other = await signInByOtp(t, pg.db);
    await merged(kept.me.customerId!, other.me.customerId!);
    const again = await signInAgain(other.phone);
    expect(again.me).toMatchObject({ id: kept.me.id, customerId: kept.me.customerId });
  });
});

describe("after a merge", () => {
  it("finds the kept record by the other record's phone", async () => {
    const kept = await makeCustomer(pg.db, { name: "Faridah Kept" });
    const other = await makeCustomer(pg.db, { name: "Faridah" });
    await merged(kept.id, other.id);
    const res = await t.post("admin", "/api/admin/booking/customer-lookup", {
      cookie: staff.desk.cookie,
      body: { branchId: ids.branch, phone: other.phone },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ customer: { id: kept.id, name: "Faridah Kept", phone: kept.phone } });
  });

  it("refuses a merge that's blocked, saying why, and moves nothing", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    const [lot] = await giveLots(other.customerId, [{ points: 500, expires: "2028-01-03" }]);
    await holdPoints(other.customerId, lot!);
    const res = await merge(kept.customerId, other.customerId);
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({
      type: "/problems/merge-blocked",
      blockers: [{ reason: "points_on_hold", customerId: other.customerId }],
    });
    expect(await profileOf(other.customerId)).toMatchObject({ mergedInto: null, points: { balance: 500 } });

    const fresh = await makeCustomer(pg.db);
    expect((await merge(fresh.id, other.customerId, staff.owner)).status).toBe(409);
    const mergedAway = await makeCustomer(pg.db, { mergedIntoId: fresh.id });
    const again = await merge(kept.customerId, mergedAway.id);
    expect(await json(again)).toMatchObject({ blockers: [{ reason: "already_merged", customerId: mergedAway.id }] });
  });

  it("merges once when the same two records are merged both ways at once", { timeout: 20_000 }, async () => {
    const a = await makeClubCustomer();
    const b = await makeClubCustomer();
    await giveLots(b.customerId, [{ points: 300, expires: "2028-01-03" }]);
    await giveLots(a.customerId, [{ points: 200, expires: "2028-01-03" }]);
    const results = await lockedRace(
      a.customerId,
      [() => merge(a.customerId, b.customerId), () => merge(b.customerId, a.customerId)],
      "customer",
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const [x, y] = [await profileOf(a.customerId), await profileOf(b.customerId)];
    const [kept, gone] = x.mergedInto ? [y, x] : [x, y];
    expect(gone.mergedInto).toEqual({ id: kept.id, name: "" });
    expect(kept.mergedInto).toBeNull();
    expect(kept.points.balance).toBe(500);
    expect(gone.points.balance).toBe(0);
  });
});

describe("merge refusals", () => {
  it("is refused to Front Desk, Detailers and Sales, and the Owner and any Branch Manager may", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    for (const who of [staff.desk, staff.detailer, staff.sales]) {
      const res = await merge(a.id, b.id, who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await profileOf(b.id)).mergedInto).toBeNull();
    expect((await merge(a.id, b.id, staff.otherManager)).status).toBe(200);
    const c = await makeCustomer(pg.db);
    expect((await merge(a.id, c.id, staff.owner)).status).toBe(200);
  });

  it("refuses when either record is the actor's own linked Customer", async () => {
    const other = await makeCustomer(pg.db);
    for (const [survivorId, otherId] of [
      [ownManager.customerId, other.id],
      [other.id, ownManager.customerId],
    ] as const) {
      const res = await merge(survivorId, otherId, ownManager);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await profileOf(other.id)).mergedInto).toBeNull();
    expect((await profileOf(ownManager.customerId)).mergedInto).toBeNull();
  });

  it("needs the actor's password, right, in this call", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    const wrong = await merge(a.id, b.id, staff.manager, { password: "cccccccccccc" });
    expect(wrong.status).toBe(403);
    expect(await problemType(wrong)).toBe("/problems/wrong-password");
    expect((await profileOf(b.id)).mergedInto).toBeNull();
    expect(await auditOf(a.id, "customer.merge")).toEqual([]);
  });

  it("is only on the admin site, with an admin session", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    const body = { survivorId: a.id, otherId: b.id, password: PASSWORD, confirmed: true };
    for (const site of ["club", "root"] as const) {
      const res = await t.post(site, "/api/admin/customers/merge", { cookie: staff.owner.cookie, body });
      expect(res.status, site).toBe(403);
    }
    const m = await makeClubCustomer();
    expect((await merge(a.id, b.id, m)).status).toBe(401);
    expect((await merge(a.id, b.id, {})).status).toBe(401);
    expect((await profileOf(b.id)).mergedInto).toBeNull();
  });

  it("answers 404 for a record that isn't there, and rejects invalid input against the contract", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    expect((await merge(a.id, "0190a000-0000-7000-8000-000000000000")).status).toBe(404);
    for (const extra of [
      { confirmed: false },
      { confirmed: "true" },
      { confirmed: undefined },
      { password: "" },
      { password: undefined },
      { otherId: a.id },
      { otherId: "nope" },
      { balance: 0 },
    ]) {
      const res = await merge(a.id, b.id, staff.manager, extra);
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
    expect((await profileOf(b.id)).mergedInto).toBeNull();
  });
});

describe("preview refusals", () => {
  it("is refused to Front Desk, Detailers and Sales", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    for (const who of [staff.desk, staff.detailer, staff.sales]) {
      const res = await preview(a.id, b.id, who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    // Customers are shared, so a Branch Manager of any Branch and the Owner may
    expect((await preview(a.id, b.id, staff.otherManager)).status).toBe(200);
    expect((await preview(a.id, b.id, staff.owner)).status).toBe(200);
  });

  it("refuses when either record is the actor's own linked Customer", async () => {
    const other = await makeCustomer(pg.db);
    for (const [survivorId, otherId] of [
      [ownManager.customerId, other.id],
      [other.id, ownManager.customerId],
    ] as const) {
      const res = await preview(survivorId, otherId, ownManager);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
  });

  it("is only on the admin site, with an admin session", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    const path = `/api/admin/customers/merge-preview?survivorId=${a.id}&otherId=${b.id}`;
    for (const site of ["club", "root"] as const) {
      expect((await t.get(site, path, { cookie: staff.owner.cookie })).status, site).toBe(403);
    }
    const m = await makeClubCustomer();
    expect((await preview(a.id, b.id, m)).status).toBe(401);
    expect((await preview(a.id, b.id, {})).status).toBe(401);
  });

  it("answers 404 for a record that isn't there, and rejects invalid input", async () => {
    const a = await makeCustomer(pg.db);
    expect((await preview(a.id, "0190a000-0000-7000-8000-000000000000")).status).toBe(404);
    for (const query of [
      "",
      `survivorId=${a.id}`,
      `survivorId=${a.id}&otherId=${a.id}`,
      `survivorId=x&otherId=${a.id}`,
    ]) {
      const res = await t.get("admin", `/api/admin/customers/merge-preview?${query}`, { cookie: staff.manager.cookie });
      expect(res.status, query).toBe(400);
    }
  });
});
