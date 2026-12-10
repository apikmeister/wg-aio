import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { JobBill, OwnedVehicleDetail } from "@wg/contract";
import { dueJobs } from "../src/bootstrap.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { json, overHttp } from "./auth-support.js";
import { billingWorld, myt, problemType } from "./billing.js";
import type { ClubCustomer } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { makeVehicle } from "./fixtures.js";
import { memoryStorage } from "./memory-storage.js";

// one story told in order: the Demo Clock only moves forward
const pg = useDb();
const bucket = memoryStorage();
const t = gatedApp(pg, (d) => ({ runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage })) }));
const { ids, staff, makeClubCustomer, makeJob, giveLots, giveVoucher } = billingWorld(pg, t);
const http = overHttp(t);
const { clockTo, pointsOf, tierOf } = http;
const sent = (who: ClubCustomer, event: string) => http.sent(who.customerId, event);
const runDue = async () => expect((await http.runDue()).status).toBe(200);

const SERVICE = {} as Record<"coating" | "wash", string>;
let expiring: ClubCustomer;
let holdJob: string;
let wallet: ClubCustomer;
let walletJob: string;
let voucherId: string;
let coated: ClubCustomer & { vehicleId: string };
let platinum: ClubCustomer;
let invited: ClubCustomer;
let latecomer: ClubCustomer;

// Lots earned years back, Tiers and the Black invitation have no API to reach them, so they're written straight in
beforeAll(async () => {
  const service = (code: string, en: string, flags: { isWash?: boolean; startsCareReminder?: boolean }) => ({
    code,
    name: { en },
    bayType: "general" as const,
    pricing: "size_class" as const,
    isAddon: false,
    isWash: flags.isWash ?? false,
    startsCareReminder: flags.startsCareReminder ?? false,
    givesWarranty: false,
    bookableOnline: true,
    sort: 2,
  });
  const [coating, wash] = await pg.db
    .insert(s.service)
    .values([
      service("ceramic_coating_care", "Ceramic Coating", { startsCareReminder: true }),
      service("premium_car_wash", "Premium Car Wash", { isWash: true }),
    ])
    .returning();
  SERVICE.coating = coating!.id;
  SERVICE.wash = wash!.id;

  expiring = await makeClubCustomer();
  await giveLots(expiring.customerId, [
    { points: 400, expires: "2027-01-20" },
    { points: 200, expires: "2027-01-21" },
    { points: 1000, expires: "2028-06-01" },
  ]);
  // two Lots that run out on the same days as others, so one run has more than one to expire
  await pg.db
    .insert(s.pointsLot)
    .values([
      lot(expiring, 100, "2027-01-20 18:00", "late-20th"),
      lot(expiring, 500, "2027-01-22 00:01", "just-after-midnight"),
    ]);
  await pg.db.update(s.customer).set({ pointsBalance: 2200 }).where(eq(s.customer.id, expiring.customerId));
  holdJob = (await makeJob({ customerId: expiring.customerId, step: "ready" })).id;

  wallet = await makeClubCustomer("ms");
  voucherId = (
    await giveVoucher(wallet.customerId, { covers: { valueSen: 2000 }, expiresAt: new Date(myt("2027-01-10 12:00")) })
  ).id;
  walletJob = (await makeJob({ customerId: wallet.customerId, step: "ready" })).id;

  const owner = await makeClubCustomer();
  const owned = await makeVehicle(pg.db, owner.customerId, { plate: "WCC 1212", make: "Perodua", model: "Myvi" });
  coated = { ...owner, vehicleId: owned.id };

  platinum = await makeClubCustomer("en", "gold");
  await giveLots(platinum.customerId, [{ points: 4000, expires: "2028-01-03" }]);
  await pg.db.update(s.customer).set({ tier: "platinum" }).where(eq(s.customer.id, platinum.customerId));

  invited = await makeClubCustomer("en", "gold");
  await giveLots(invited.customerId, [{ points: 24000, expires: "2028-01-03" }]);
  await pg.db
    .update(s.customer)
    .set({ tier: "black", blackInvitedUntil: new Date(myt("2027-03-01 10:00")) })
    .where(eq(s.customer.id, invited.customerId));
  await pg.db.insert(s.tierChange).values({
    customerId: invited.customerId,
    fromTier: "platinum",
    toTier: "black",
    reason: "black_invite",
    at: new Date(myt("2026-03-01 10:00")),
    seenAt: new Date(myt("2026-03-02 10:00")),
  });
});

let lotN = 0;
function lot(who: ClubCustomer, points: number, expires: string, key: string) {
  return {
    customerId: who.customerId,
    companyId: ids.detailing,
    category: "job_payment" as const,
    amount: points,
    remaining: points,
    earnedAt: new Date(myt("2025-01-20 12:00")),
    availableAt: new Date(myt("2025-01-27 12:00")),
    expiresAt: new Date(myt(expires)),
    qualifying: true,
    status: "available" as const,
    sourceKey: `test:${key}:${++lotN}`,
  };
}

const collect = async (jobId: string) =>
  expect((await t.post("admin", `/api/admin/jobs/${jobId}/collect`, { cookie: staff.desk.cookie })).status).toBe(200);

// a Ready Job on the coated Vehicle, paid at the counter and Collected
async function collectOnVehicle(serviceId: string, priceSen: number) {
  const job = await makeJob({
    customerId: coated.customerId,
    step: "ready",
    depositSen: 0,
    work: [{ serviceId, priceSen, tierDiscountable: true }],
  });
  await pg.db.update(s.job).set({ vehicleId: coated.vehicleId }).where(eq(s.job.id, job.id));
  const res = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
    cookie: staff.desk.cookie,
    body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: priceSen }] },
  });
  expect(res.status).toBe(201);
  await collect(job.id);
}

const careDue = async () => {
  const res = await t.get("club", `/api/club/vehicles/${coated.vehicleId}`, { cookie: coated.cookie });
  return (await json<z.infer<typeof OwnedVehicleDetail>>(res)).careReminder;
};

const walletBill = async () => {
  const res = await t.get("club", `/api/club/jobs/${walletJob}/bill`, { cookie: wallet.cookie });
  expect(res.status).toBe(200);
  return json<z.infer<typeof JobBill>>(res);
};

describe("WG Club on the Demo Clock", () => {
  it("sets a Care Reminder 3 months after a coating is Collected", async () => {
    await collectOnVehicle(SERVICE.coating, 43000);
    expect(await careDue()).toEqual({ dueOn: "2027-03-12", paused: false, overdue: false });
  });

  it("reminds about expiring Points 30 days before, at 10:00, once per Lot", async () => {
    await clockTo("2026-12-21 09:59");
    expect(await sent(expiring, "points.expiring")).toEqual([]);
    await clockTo("2026-12-21 10:00");
    await runDue();
    const first = await sent(expiring, "points.expiring");
    expect(first.map((m) => m.body)).toEqual([
      "500 of your WG Club Points expire on 20/01/2027. Spend them at any WG Detailing Branch.",
    ]);
    expect((await pointsOf(expiring)).expiringSoon).toEqual([
      { points: 400, expiresAt: myt("2027-01-20 12:00") },
      { points: 100, expiresAt: myt("2027-01-20 18:00") },
    ]);
    await clockTo("2026-12-22 10:00");
    expect((await sent(expiring, "points.expiring")).map((m) => m.body)).toEqual([
      "500 of your WG Club Points expire on 20/01/2027. Spend them at any WG Detailing Branch.",
      "200 of your WG Club Points expire on 21/01/2027. Spend them at any WG Detailing Branch.",
    ]);
  });

  it("reminds about a Voucher 14 days before it expires, at 10:00, in the Customer's language", async () => {
    await clockTo("2026-12-27 09:59");
    expect(await sent(wallet, "voucher.expiring")).toEqual([]);
    await clockTo("2026-12-27 10:00");
    await runDue();
    const reminders = await sent(wallet, "voucher.expiring");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ language: "ms", channel: "whatsapp" });
    expect(reminders[0]!.body).toBe(
      "Baucar WG Club anda RM20 off akan luput pada 10/01/2027. Baucar yang tidak digunakan tidak dipulangkan, jadi gunakannya sebelum itu.",
    );
  });

  it("drops a Tier one step at the monthly check on the 1st, and holds an invited Black", async () => {
    await clockTo("2027-01-01 00:14");
    expect((await tierOf(platinum)).tier).toBe("platinum");
    await clockTo("2027-01-01 00:15");
    await runDue();
    expect(await tierOf(platinum)).toMatchObject({
      tier: "gold",
      history: [{ fromTier: "platinum", toTier: "gold", reason: "monthly_check", at: myt("2027-01-01 00:15") }],
      moment: null,
    });
    expect((await sent(platinum, "tier.change")).map((m) => m.body)).toEqual([
      "Your WG Club Tier is now Gold, after this month's check of the Qualifying Points you earned in the last 12 months.",
    ]);
    expect(await tierOf(invited)).toMatchObject({ tier: "black", heldUntil: myt("2027-03-01 10:00") });
  });

  it("expires an unused Voucher at its time, can't use it after, and gives nothing back for it", async () => {
    await clockTo("2027-01-10 11:59");
    expect((await walletBill()).vouchers.map((v) => v.id)).toEqual([voucherId]);
    await clockTo("2027-01-10 12:00");
    await runDue();
    expect((await walletBill()).vouchers).toEqual([]);
    const tried = await t.post("club", `/api/club/jobs/${walletJob}/checkout`, {
      cookie: wallet.cookie,
      body: { voucherId, points: 0 },
    });
    expect(tried.status).toBe(422);
    expect(await problemType(tried)).toBe("/problems/voucher-not-usable");
    expect(await pointsOf(wallet)).toMatchObject({ balance: 0, pendingTotal: 0, movements: [] });
  });

  it("sends the 7-day reminder at 10:00, and nothing twice", async () => {
    await clockTo("2027-01-13 10:00");
    await runDue();
    // the 30-day ones for the 20th, the 21st and the 22nd, then the 7-day one for the 20th
    expect((await sent(expiring, "points.expiring")).map((m) => m.body.slice(0, 47))).toEqual([
      "500 of your WG Club Points expire on 20/01/2027",
      "200 of your WG Club Points expire on 21/01/2027",
      "500 of your WG Club Points expire on 22/01/2027",
      "500 of your WG Club Points expire on 20/01/2027",
    ]);
  });

  it("keeps Points spendable through their expiry day, then expires them at 00:05, oldest first", async () => {
    await clockTo("2027-01-21 00:04");
    expect(await pointsOf(expiring)).toMatchObject({ balance: 2200, spendable: 2200 });
    expect((await pointsOf(expiring)).expiringSoon[0]).toEqual({ points: 400, expiresAt: myt("2027-01-20 12:00") });
    await clockTo("2027-01-21 00:05");
    const after = await pointsOf(expiring);
    expect(after).toMatchObject({ balance: 1700, spendable: 1700 });
    expect(after.expiringSoon[0]).toEqual({ points: 200, expiresAt: myt("2027-01-21 12:00") });
    expect(after.movements.slice(0, 2).map((m) => [m.type, m.points, m.balanceAfter, m.at, m.label])).toEqual([
      ["expire", -100, 1700, myt("2027-01-21 00:05"), "Expired"],
      ["expire", -400, 1800, myt("2027-01-21 00:05"), "Expired"],
    ]);
    await runDue();
    expect((await pointsOf(expiring)).movements.filter((m) => m.type === "expire")).toHaveLength(2);
  });

  it("never expires Points while they're on hold", async () => {
    // the 200 from the 21st is still spendable, so the hold takes it first
    await clockTo("2027-01-22 00:00");
    const started = await t.post("club", `/api/club/jobs/${holdJob}/checkout`, {
      cookie: expiring.cookie,
      body: { points: 500 },
    });
    expect(started.status).toBe(201);
    await clockTo("2027-01-22 00:05");
    expect(await pointsOf(expiring)).toMatchObject({ balance: 1700, spendable: 1200, onHold: 500 });
    // the hold runs out at 00:15 and goes back, and only then does the 200 expire
    await clockTo("2027-01-22 00:16");
    expect(await pointsOf(expiring)).toMatchObject({ balance: 1500, spendable: 1500, onHold: 0 });
    await clockTo("2027-01-23 00:05");
    expect(await pointsOf(expiring)).toMatchObject({ balance: 1000, spendable: 1000 });
  });

  it("checks a Customer who joined since the last 1st on the next one", async () => {
    latecomer = await makeClubCustomer("en", "gold");
    await clockTo("2027-02-01 00:15");
    expect(await tierOf(latecomer)).toMatchObject({
      tier: "silver",
      history: [{ fromTier: "gold", toTier: "silver", reason: "monthly_check", at: myt("2027-02-01 00:15") }],
    });
  });

  it("keeps an invited Black until the moment its 12 months are up", async () => {
    expect((await tierOf(platinum)).tier).toBe("silver");
    expect((await tierOf(invited)).tier).toBe("black");
    // the 1 Mar check runs at 00:15, before the invitation ends at 10:00
    await clockTo("2027-03-01 00:15");
    expect(await tierOf(invited)).toMatchObject({ tier: "black", heldUntil: myt("2027-03-01 10:00") });
    await clockTo("2027-03-01 10:00");
    expect(await tierOf(invited)).toMatchObject({ tier: "black", heldUntil: null });
  });

  it("sends the Care Reminder at 10:00 on its due date, and a Premium Car Wash starts the count again", async () => {
    await clockTo("2027-03-12 09:59");
    expect(await sent(coated, "care_reminder.due")).toEqual([]);
    await clockTo("2027-03-12 10:00");
    await runDue();
    const care = await sent(coated, "care_reminder.due");
    expect(care.map((m) => m.body)).toEqual([
      "It's time for your Perodua Myvi (WCC 1212)'s coating care wash. Book a Premium Car Wash at any WG Detailing Branch to keep the coating at its best.",
    ]);

    await collectOnVehicle(SERVICE.wash, 3000);
    expect(await careDue()).toEqual({ dueOn: "2027-06-12", paused: false, overdue: false });
  });

  it("checks the invited Black like anyone else once its 12 months are up", async () => {
    await clockTo("2027-04-01 00:15");
    expect(await tierOf(invited)).toMatchObject({ tier: "platinum", heldUntil: null });
    await runDue();
    expect((await tierOf(invited)).tier).toBe("platinum");
  });

  it("sends the next Care Reminder 3 months after the wash", async () => {
    await clockTo("2027-06-12 10:00");
    expect(await sent(coated, "care_reminder.due")).toHaveLength(2);
  });

  it("counts Qualifying Points over the last 12 months as of the read, not the last check", async () => {
    // the coating was earned on 12 Dec 2026 at 08:00, the wash on 12 Mar 2027
    await clockTo("2027-12-12 07:59");
    expect((await tierOf(coated)).qualifying).toBe(460);
    await clockTo("2027-12-12 08:00");
    expect((await tierOf(coated)).qualifying).toBe(30);
  });
});
