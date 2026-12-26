import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { CustomerProfile, CustomerSearchResult } from "@wg/contract";
import { json, makeStaff, overHttp, signInStaff } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import * as s from "../src/db/schema/index.js";
import { billingWorld, myt, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { makeCustomer, makeVehicle } from "./fixtures.js";

const pg = useDb();
const t = gatedApp(pg);
const { ids, bays, staff, ownManager, makeClubCustomer, makeJob, giveLots, giveVoucher, setManagerPins } = billingWorld(
  pg,
  t,
);
const { clockTo } = overHttp(t);

type Profile = z.infer<typeof CustomerProfile>;
type Found = z.infer<typeof CustomerSearchResult>["customers"][number];

let names = 0;
// a name no other test's Customer shares, so a search finds only this one
const uniqueName = (first = "Zulaikha") => `${first} Qx${String(++names).padStart(3, "0")}`;

const search = (q: string, who: Cookie = staff.desk) =>
  t.get("admin", `/api/admin/customers?q=${encodeURIComponent(q)}`, { cookie: who.cookie });
const found = async (q: string, who: Cookie = staff.desk) => {
  const res = await search(q, who);
  expect(res.status, q).toBe(200);
  return (await json<{ customers: Found[] }>(res)).customers;
};

describe("searching Customers", () => {
  it("finds a Customer by name, phone or plate, with the phone masked", async () => {
    const name = uniqueName();
    const c = await makeCustomer(pg.db, { name });
    await makeVehicle(pg.db, c.id, { plate: "QAA 7311", make: "Perodua", model: "Myvi" });
    const last4 = c.phone.slice(-4);
    const expected = {
      id: c.id,
      name,
      phone: `011-•••• ${last4}`,
      tier: "silver",
      plates: ["QAA 7311"],
      mergedInto: null,
    };

    expect(await found(name.split(" ")[1]!.toLowerCase())).toEqual([expected]);
    expect(await found(c.phone)).toEqual([expected]);
    expect(await found("011-0000 " + last4)).toEqual([expected]);
    expect(await found("qaa7311")).toEqual([expected]);
    expect(JSON.stringify(await found(name))).not.toContain(c.phone);
  });

  it("shows a merged record pointing to the record that was kept", async () => {
    const name = uniqueName("Hafiz");
    const kept = await makeCustomer(pg.db, { name: `${name} Kept` });
    const merged = await makeCustomer(pg.db, { name, mergedIntoId: kept.id });
    const results = await found(name);
    expect(results.find((r) => r.id === merged.id)).toMatchObject({
      mergedInto: { id: kept.id, name: `${name} Kept` },
    });
    expect(results.find((r) => r.id === kept.id)).toMatchObject({ mergedInto: null });
  });

  it("finds nothing for a name nobody has", async () => {
    expect(await found("Nobody Qzzzz")).toEqual([]);
  });
});

const profile = (id: string, who: Cookie = staff.desk) =>
  t.get("admin", `/api/admin/customers/${id}`, { cookie: who.cookie });
const opened = async (id: string, who: Cookie = staff.desk) => {
  const res = await profile(id, who);
  expect(res.status).toBe(200);
  return json<Profile>(res);
};
const auditOf = async (customerId: string, action: string) => {
  const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, {
    cookie: staff.owner.cookie,
  });
  expect(res.status).toBe(200);
  return (await json<{ entries: Record<string, unknown>[] }>(res)).entries;
};

describe("a Customer's profile", () => {
  it("shows the Garage, Jobs at every Branch, the Points with their Lots, Tier history, Login and Vouchers", async () => {
    const m = await makeClubCustomer();
    const here = await makeJob({ customerId: m.customerId, step: "collected" });
    const there = await makeJob({ customerId: m.customerId, step: "in_progress", branch: ids.otherBranch });
    const [lot] = await giveLots(m.customerId, [{ points: 1200, expires: "2028-01-03" }]);
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    await pg.db.insert(s.tierChange).values({
      customerId: m.customerId,
      fromTier: "silver",
      toTier: "gold",
      reason: "qualifying_up",
      at: new Date(myt("2026-06-01 10:00")),
    });

    const p = await opened(m.customerId);
    expect(p).toMatchObject({
      id: m.customerId,
      phone: m.phone,
      mergedInto: null,
      login: { status: "active", email: null, emailVerified: false },
      garage: [
        { id: here.vehicleId, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
        { id: there.vehicleId, plate: "WXY 8812" },
      ],
      points: {
        balance: 1200,
        pending: 0,
        debt: 0,
        onHold: 0,
        lots: [
          {
            id: lot,
            category: "job_payment",
            company: { id: ids.detailing, name: "WG Detailing" },
            amount: 1200,
            remaining: 1200,
            status: "available",
            earnedAt: "2026-01-03T12:00:00+08:00",
            expiresAt: "2028-01-03T12:00:00+08:00",
            qualifying: true,
            originLotId: null,
          },
        ],
      },
      tier: {
        tier: "silver",
        qualifying: 1200,
        heldUntil: null,
        history: [{ fromTier: "silver", toTier: "gold", reason: "qualifying_up", at: "2026-06-01T10:00:00+08:00" }],
      },
      vouchers: [
        {
          id: voucher.id,
          kind: "reward",
          status: "active",
          name: { en: "RM20 off" },
          company: { id: ids.detailing, name: "WG Detailing" },
          expiresAt: "2027-03-01T12:00:00+08:00",
        },
      ],
      approvers: [],
      can: { adjust: false, merge: false, inviteBlack: false, cancelVoucher: true, qualifyingAdjustment: false },
    });
    const jobs = new Map(p.jobs.map((j) => [j.id, j]));
    expect(jobs.get(here.id)).toMatchObject({
      code: here.code,
      step: "collected",
      branch: { id: ids.branch },
      vehicle: { plate: "WXY 8812", make: "Honda", model: "Civic FE" },
      start: "2026-12-12T06:00:00+08:00",
      readOnly: false,
    });
    expect(jobs.get(there.id)).toMatchObject({ step: "in_progress", branch: { id: ids.otherBranch }, readOnly: true });

    const owners = await opened(m.customerId, staff.owner);
    expect(owners.jobs.every((j) => !j.readOnly)).toBe(true);
    expect(owners.can).toEqual({
      adjust: true,
      merge: true,
      inviteBlack: true,
      cancelVoucher: true,
      qualifyingAdjustment: true,
    });
    expect((await opened(m.customerId, staff.manager)).can).toEqual({
      adjust: true,
      merge: true,
      inviteBlack: false,
      cancelVoucher: true,
      qualifyingAdjustment: false,
    });
  });

  it("shows each Job's work and what was paid, the last 12 months' total and what was Pending at each movement", async () => {
    const m = await makeClubCustomer();
    const job = await makeJob({ customerId: m.customerId, step: "collected" });
    const pay = (amountSen: number, paidAt: string, status: "succeeded" | "voided" = "succeeded") =>
      pg.db.insert(s.payment).values({
        jobId: job.id,
        companyId: ids.detailing,
        branchId: ids.branch,
        kind: "balance",
        channel: "counter",
        method: "duitnow_qr",
        amountSen,
        status,
        ...(status === "voided"
          ? { voidByLoginId: staff.desk.id, voidApproverLoginId: staff.manager.id, voidReason: "Typed twice" }
          : {}),
        paidAt: new Date(myt(paidAt)),
        sourceKey: `test:${uuid()}`,
      });
    await pay(100000, "2026-12-01 10:00");
    await pay(70000, "2025-06-01 10:00");
    await pay(5000, "2026-12-01 10:00", "voided");
    // makeJob paid a RM100 Deposit too; the Lot is Pending for a week
    const [lot] = await giveLots(m.customerId, [{ points: 900, expires: "2028-12-01" }]);
    await pg.db
      .update(s.pointsLot)
      .set({ availableAt: new Date(myt("2026-12-08 10:00")) })
      .where(eq(s.pointsLot.id, lot!));
    const move = async (at: string, points: number, balanceAfter: number, lots: string[]) => {
      const [row] = await pg.db
        .insert(s.pointsMovement)
        .values({
          customerId: m.customerId,
          type: points > 0 ? "earn" : "spend",
          category: points > 0 ? "job_payment" : "detailing_checkout",
          points,
          balanceAfter,
          companyId: ids.detailing,
          at: new Date(myt(at)),
          sourceKey: `test:${uuid()}`,
        })
        .returning();
      for (const lotId of lots) await pg.db.insert(s.pointsMovementLot).values({ movementId: row!.id, lotId, points });
    };
    await move("2026-12-01 10:00", 900, 0, [lot!]);
    await move("2026-12-09 10:00", -100, 800, [lot!]);

    const p = await opened(m.customerId);
    expect(p.jobs[0]).toMatchObject({ paidSen: 180000, workSen: 105000 });
    expect(p.jobs[0]!.services).toHaveLength(2);
    expect(p.paid12m).toEqual({ jobsSen: 110000, carsSen: 0 });
    expect(p.points.movements.slice(0, 2).map((x) => [x.points, x.balanceAfter, x.pendingAfter])).toEqual([
      [-100, 800, 0],
      [900, 0, 900],
    ]);
  });

  it("lists the Bookings from today on at every Branch, soonest first, read-only outside the actor's own", async () => {
    const m = await makeClubCustomer();
    const car = await makeVehicle(pg.db, m.customerId, { plate: "VBN 2207", make: "Perodua", model: "Myvi" });
    const [otherBay] = await pg.db.select().from(s.bay).where(eq(s.bay.branchId, ids.otherBranch));
    let made = 0;
    const book = async (
      branchId: string,
      day: string,
      [from, to]: [string, string],
      status: (typeof s.booking.$inferInsert)["status"],
    ) => {
      const [row] = await pg.db
        .insert(s.booking)
        .values({
          code: `BK${m.customerId.slice(-4)}${++made}`,
          branchId,
          bayId: branchId === ids.branch ? bays[0]! : otherBay!.id,
          timeRange: `[${myt(`${day} ${from}`)},${myt(`${day} ${to}`)})`,
          customerId: m.customerId,
          vehicleId: car.id,
          kind: "service",
          status,
          holdExpiresAt: status === "tentative" ? new Date(myt("2026-12-12 08:15")) : null,
          sizeClass: "S",
          depositRequiredSen: 0,
          source: "online",
          createdByLoginId: staff.desk.id,
          qrTokenHash: Buffer.from(`${m.customerId}:${made}`),
        })
        .returning();
      return row!;
    };
    await book(ids.branch, "2026-12-11", ["10:00", "11:00"], "confirmed");
    const late = await book(ids.branch, "2026-12-12", ["07:00", "08:00"], "confirmed");
    const later = await book(ids.otherBranch, "2026-12-12", ["14:00", "15:30"], "confirmed");
    await book(ids.branch, "2026-12-14", ["10:00", "11:00"], "cancelled");
    const held = await book(ids.branch, "2026-12-15", ["09:00", "10:00"], "tentative");

    const p = await opened(m.customerId);
    expect(p.bookings).toEqual([
      {
        id: late.id,
        code: late.code,
        kind: "service",
        status: "confirmed",
        branch: { id: ids.branch, code: expect.any(String), name: expect.any(Object) },
        vehicle: { plate: "VBN 2207", make: "Perodua", model: "Myvi" },
        start: "2026-12-12T07:00:00+08:00",
        end: "2026-12-12T08:00:00+08:00",
        readOnly: false,
      },
      expect.objectContaining({
        id: later.id,
        branch: expect.objectContaining({ id: ids.otherBranch }),
        start: "2026-12-12T14:00:00+08:00",
        end: "2026-12-12T15:30:00+08:00",
        readOnly: true,
      }),
      expect.objectContaining({ id: held.id, status: "tentative", readOnly: false }),
    ]);

    const elsewhere = await opened(m.customerId, staff.otherManager);
    expect(elsewhere.bookings.map((b) => [b.id, b.readOnly])).toEqual([
      [late.id, true],
      [later.id, false],
      [held.id, true],
    ]);
    expect((await opened(m.customerId, staff.owner)).bookings.every((b) => !b.readOnly)).toBe(true);
    expect((await opened((await makeCustomer(pg.db)).id)).bookings).toEqual([]);
  });

  it("audits every opening: who looked at whom", async () => {
    const m = await makeClubCustomer();
    await opened(m.customerId, staff.desk);
    await opened(m.customerId, staff.owner);
    const entries = await auditOf(m.customerId, "customer.view");
    expect(entries.map((e) => [(e.actor as { id: string }).id, e.after])).toEqual([
      [staff.owner.id, { via: "profile" }],
      [staff.desk.id, { via: "profile" }],
    ]);
    expect(entries[1]).toMatchObject({ branch: { id: ids.branch }, customer: { id: m.customerId } });
  });

  it("shows a Customer with no Login as unclaimed, and a merged one pointing to the record kept", async () => {
    const kept = await makeCustomer(pg.db, { name: "Rosnah Kept" });
    const merged = await makeCustomer(pg.db, { name: "Rosnah", mergedIntoId: kept.id });
    expect(await opened(merged.id)).toMatchObject({
      login: { status: "unclaimed", email: null, emailVerified: false },
      mergedInto: { id: kept.id, name: "Rosnah Kept" },
      can: { adjust: false, merge: false, inviteBlack: false, cancelVoucher: false, qualifyingAdjustment: false },
      approvers: [],
    });
  });

  it("shows a Voucher past its expiry as expired before the daily run catches up", async () => {
    const m = await makeClubCustomer();
    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, expiresAt: new Date(myt("2026-12-11 12:00")) });
    const [v] = (await opened(m.customerId)).vouchers;
    expect(v).toMatchObject({ status: "expired", expiresAt: "2026-12-11T12:00:00+08:00" });
  });

  // last here: it gives the managers their PINs
  it("names the managers whose PIN approves a Voucher cancel at the actor's own counter", async () => {
    await setManagerPins();
    const m = await makeClubCustomer();
    const approverIds = async (who: Cookie) => (await opened(m.customerId, who)).approvers.map((a) => a.id).sort();
    expect(await approverIds(staff.desk)).toEqual([staff.owner.id, staff.manager.id, ownManager.id].sort());
    expect(await approverIds(staff.manager)).toEqual([staff.owner.id, staff.manager.id, ownManager.id].sort());
    expect(await approverIds(staff.otherManager)).toEqual([staff.owner.id, staff.otherManager.id].sort());
    expect(await approverIds(staff.owner)).toEqual([staff.owner.id]);
    // nobody approves for their own Customer
    expect((await opened(ownManager.customerId, staff.desk)).approvers.map((a) => a.id)).not.toContain(ownManager.id);
  });
});

describe("profile refusals", () => {
  it("is refused to Detailers and Sales", async () => {
    const c = await makeCustomer(pg.db);
    for (const who of [staff.detailer, staff.sales]) {
      const res = await profile(c.id, who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect(await auditOf(c.id, "customer.view")).toEqual([]);
  });

  it("refuses the actor's own linked Customer", async () => {
    const res = await profile(ownManager.customerId, ownManager);
    expect(res.status).toBe(403);
    expect(await problemType(res)).toBe("/problems/forbidden");
    expect((await profile(ownManager.customerId, staff.manager)).status).toBe(200);
  });

  it("is only on the admin site, with an admin session", async () => {
    const c = await makeCustomer(pg.db);
    for (const site of ["club", "root"] as const) {
      expect((await t.get(site, `/api/admin/customers/${c.id}`, { cookie: staff.owner.cookie })).status).toBe(403);
    }
    const m = await makeClubCustomer();
    expect((await profile(m.customerId, m)).status).toBe(401);
    expect((await profile(c.id, {})).status).toBe(401);
  });

  it("answers 404 for a Customer who isn't there, and 400 for a bad id", async () => {
    expect((await profile("0190a000-0000-7000-8000-000000000000")).status).toBe(404);
    expect((await profile("nope")).status).toBe(400);
  });
});

describe("search refusals", () => {
  it("is refused to Detailers, and Sales keeps only its own lookup", async () => {
    for (const who of [staff.detailer, staff.sales]) {
      const res = await search("Ahmad", who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
  });

  it("leaves out the actor's own linked Customer", async () => {
    const [own] = await pg.db.select().from(s.customer).where(eq(s.customer.id, ownManager.customerId));
    expect((await found(own!.phone, staff.manager)).map((r) => r.id)).toEqual([own!.id]);
    expect(await found(own!.phone, ownManager)).toEqual([]);
  });

  it("is only on the admin site, with an admin session", async () => {
    for (const site of ["club", "root"] as const) {
      const res = await t.get(site, "/api/admin/customers?q=Ahmad", { cookie: staff.owner.cookie });
      expect(res.status, site).toBe(403);
    }
    const m = await makeClubCustomer();
    expect((await search("Ahmad", m)).status).toBe(401);
    expect((await search("Ahmad", {})).status).toBe(401);
  });

  it("rejects invalid input against the contract", async () => {
    for (const query of ["", "q=", "q=a", "q=%20%20a%20", `q=${"x".repeat(101)}`, "q=Ahmad&limit=0", "q=Ahmad&x=1"]) {
      const res = await t.get("admin", `/api/admin/customers?${query}`, { cookie: staff.desk.cookie });
      expect(res.status, query).toBe(400);
    }
  });
});

// last in the file: it moves the Demo Clock on, and the clock never goes back
describe("inviting to Black", () => {
  const ownOwner = {} as { id: string; cookie: string; customerId: string };
  beforeAll(async () => {
    const own = await makeCustomer(pg.db);
    const row = await makeStaff(pg.db, "owner", null, { customerId: own.id, phone: own.phone });
    Object.assign(ownOwner, { id: row.id, customerId: own.id, cookie: await signInStaff(t, row.email!) });
    await clockTo("2026-12-20 09:00");
  });

  const invite = (id: string, who: Cookie = staff.owner) =>
    t.post("admin", `/api/admin/customers/${id}/black-invite`, { cookie: who.cookie });

  it("holds Black for 12 months from the Demo Clock's now, in the Tier history, audited", async () => {
    const m = await makeClubCustomer();
    const res = await invite(m.customerId);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ tier: "black", heldUntil: "2027-12-20T09:00:00+08:00" });

    expect((await opened(m.customerId, staff.owner)).tier).toMatchObject({
      tier: "black",
      heldUntil: "2027-12-20T09:00:00+08:00",
      history: [{ fromTier: "silver", toTier: "black", reason: "black_invite", at: "2026-12-20T09:00:00+08:00" }],
    });
    expect(await auditOf(m.customerId, "tier.black_invite")).toEqual([
      expect.objectContaining({
        actor: expect.objectContaining({ id: staff.owner.id }),
        before: { tier: "silver", heldUntil: null },
        after: { tier: "black", heldUntil: "2027-12-20T09:00:00+08:00" },
      }),
    ]);
  });

  it("renews an invitation that's still running from today", async () => {
    const m = await makeClubCustomer();
    await pg.db
      .update(s.customer)
      .set({ tier: "black", blackInvitedUntil: new Date(myt("2027-02-01 10:00")) })
      .where(eq(s.customer.id, m.customerId));
    expect(await json(await invite(m.customerId))).toEqual({
      tier: "black",
      heldUntil: "2027-12-20T09:00:00+08:00",
    });
    expect((await opened(m.customerId, staff.owner)).tier.history).toEqual([
      { fromTier: "black", toTier: "black", reason: "black_invite", at: "2026-12-20T09:00:00+08:00" },
    ]);
    expect(await auditOf(m.customerId, "tier.change")).toEqual([
      expect.objectContaining({
        actor: expect.objectContaining({ id: staff.owner.id }),
        target: expect.objectContaining({ type: "tier_change" }),
        before: { tier: "black" },
        after: { tier: "black" },
      }),
    ]);
  });

  it("is refused to everyone but the Owner, and on the Owner's own linked Customer", async () => {
    const m = await makeClubCustomer();
    for (const who of [staff.manager, staff.desk, staff.detailer, staff.sales]) {
      const res = await invite(m.customerId, who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    const own = await invite(ownOwner.customerId, ownOwner);
    expect(own.status).toBe(403);
    expect(await problemType(own)).toBe("/problems/forbidden");
    expect((await opened(m.customerId, staff.owner)).tier).toMatchObject({ tier: "silver", history: [] });
    expect((await opened(ownOwner.customerId, staff.owner)).tier).toMatchObject({ tier: "silver", history: [] });
  });

  it("is only on the admin site, with an admin session", async () => {
    const m = await makeClubCustomer();
    for (const site of ["club", "root"] as const) {
      const res = await t.post(site, `/api/admin/customers/${m.customerId}/black-invite`, {
        cookie: staff.owner.cookie,
      });
      expect(res.status, site).toBe(403);
    }
    expect((await invite(m.customerId, m)).status).toBe(401);
    expect((await invite(m.customerId, {})).status).toBe(401);
    expect((await opened(m.customerId, staff.owner)).tier).toMatchObject({ tier: "silver" });
  });

  it("refuses a merged record, a Customer who isn't there and a bad id", async () => {
    const kept = await makeCustomer(pg.db);
    const merged = await makeCustomer(pg.db, { mergedIntoId: kept.id });
    const res = await invite(merged.id);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/already-merged");
    expect((await invite("0190a000-0000-7000-8000-000000000000")).status).toBe(404);
    expect((await invite("nope")).status).toBe(400);
  });
});
