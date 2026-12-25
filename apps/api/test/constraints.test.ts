import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { useDb } from "./db.js";
import {
  fakePhone,
  makeBooking,
  makeCarSale,
  makeCustomer,
  makeJob,
  makeOrg,
  refusal,
  slot,
  sourceKey,
} from "./fixtures.js";
import type { Org } from "./fixtures.js";

const pg = useDb();

describe("bay_claim", () => {
  let org: Org;
  beforeAll(async () => {
    org = await makeOrg(pg.db);
  });

  const claim = async (bayId: string, from: string, to: string, owner: "booking" | "job" = "booking") => {
    const id =
      owner === "booking"
        ? { bookingId: (await makeBooking(pg.db, org)).id }
        : { jobId: (await makeJob(pg.db, org)).id };
    return pg.db.insert(s.bayClaim).values({ bayId, timeRange: slot(from, to, "2027-01-04"), ...id });
  };

  it("refuses two claims on one Bay at overlapping times, Booking or Job", async () => {
    await claim(org.bayA.id, "09:00", "11:00");
    expect(await refusal(claim(org.bayA.id, "10:30", "12:00"))).toMatchObject({ code: "23P01" });
    expect(await refusal(claim(org.bayA.id, "10:30", "12:00", "job"))).toMatchObject({ code: "23P01" });
  });

  it("allows back-to-back slots and the same time on another Bay", async () => {
    await claim(org.bayA.id, "13:00", "13:30");
    await expect(claim(org.bayA.id, "13:30", "14:00")).resolves.toBeDefined();
    await expect(claim(org.bayB.id, "13:00", "13:30", "job")).resolves.toBeDefined();
  });

  it("belongs to exactly one of a Booking or a Job", async () => {
    const booking = await makeBooking(pg.db, org);
    const job = await makeJob(pg.db, org);
    const range = slot("15:00", "15:30", "2027-01-04");
    expect(
      await refusal(
        pg.db.insert(s.bayClaim).values({ bayId: org.bayB.id, timeRange: range, bookingId: booking.id, jobId: job.id }),
      ),
    ).toMatchObject({ code: "23514" });
    expect(await refusal(pg.db.insert(s.bayClaim).values({ bayId: org.bayB.id, timeRange: range }))).toMatchObject({
      code: "23514",
    });
  });

  it("refuses an open-ended or empty range", async () => {
    const booking = await makeBooking(pg.db, org);
    for (const timeRange of ["[2027-01-05 09:00+08,)", "empty"]) {
      expect(
        await refusal(pg.db.insert(s.bayClaim).values({ bayId: org.bayB.id, timeRange, bookingId: booking.id })),
      ).toMatchObject({ code: "23514" });
    }
  });
});

describe("payment", () => {
  let org: Org;
  let jobId: string;
  let carSaleId: string;
  beforeAll(async () => {
    org = await makeOrg(pg.db);
    jobId = (await makeJob(pg.db, org)).id;
    carSaleId = (await makeCarSale(pg.db)).id;
  });

  const pay = (over: Partial<typeof s.payment.$inferInsert>) =>
    pg.db.insert(s.payment).values({
      jobId,
      companyId: org.company.id,
      branchId: org.branch.id,
      kind: "balance",
      channel: "counter",
      method: "duitnow_qr",
      amountSen: 25000,
      status: "succeeded",
      paidAt: new Date("2026-12-12T04:00:00Z"),
      sourceKey: sourceKey(),
      ...over,
    });

  it("takes a counter payment for a Job and a showroom payment for a car sale", async () => {
    await expect(pay({})).resolves.toBeDefined();
    await expect(
      pay({ jobId: null, carSaleId, branchId: null, kind: "car_sale", channel: "showroom", method: "financing" }),
    ).resolves.toBeDefined();
  });

  it("belongs to exactly one of a Booking, a Job or a car sale", async () => {
    expect(await refusal(pay({ jobId: null }))).toMatchObject({ code: "23514" });
    expect(await refusal(pay({ carSaleId }))).toMatchObject({ code: "23514" });
  });

  it("keeps car-sale methods to car sales and detailing methods to detailing", async () => {
    expect(await refusal(pay({ method: "bank_transfer" }))).toMatchObject({ code: "23514" });
    expect(
      await refusal(
        pay({ jobId: null, carSaleId, branchId: null, kind: "car_sale", channel: "showroom", method: "duitnow_qr" }),
      ),
    ).toMatchObject({ code: "23514" });
    expect(await refusal(pay({ channel: "counter", method: "fpx" }))).toMatchObject({ code: "23514" });
  });

  it("is always a positive amount", async () => {
    expect(await refusal(pay({ amountSen: 0 }))).toMatchObject({ code: "23514" });
  });

  it("refuses a second payment with the same source_key", async () => {
    const key = sourceKey();
    await pay({ sourceKey: key });
    expect(await refusal(pay({ sourceKey: key }))).toMatchObject({ code: "23505" });
  });

  it("needs who voided it, who approved and why, once voided", async () => {
    expect(await refusal(pay({ status: "voided" }))).toMatchObject({ code: "23514" });
  });
});

describe("listing", () => {
  it("can be a draft, hidden from the public site", async () => {
    const [stock] = await pg.db.insert(s.vehicle).values({ sizeClass: "L", isStock: true }).returning();
    const [row] = await pg.db
      .insert(s.listing)
      .values({
        vehicleId: stock!.id,
        priceSen: 6_000_000,
        description: { en: "Back in stock" },
        body: "suv",
        transmission: "automatic",
        mileageKm: 51000,
        status: "draft",
        published: false,
      })
      .returning();
    expect(row!.status).toBe("draft");
  });

  it("can go back to draft from published when a sale is cancelled", async () => {
    const sale = await makeCarSale(pg.db);
    await expect(
      pg.db.update(s.listing).set({ status: "draft" }).where(eq(s.listing.id, sale.listingId)),
    ).resolves.toBeDefined();
  });
});

describe("closed_date", () => {
  const close = (over: Partial<typeof s.closedDate.$inferInsert>) =>
    pg.db
      .insert(s.closedDate)
      .values({ date: "2027-03-30", kind: "public_holiday", reason: { en: "Holiday" }, ...over });

  it("lets a state public holiday close only the Branches in that state", async () => {
    const org = await makeOrg(pg.db);
    await expect(close({ branchId: org.branch.id, date: "2027-03-31" })).resolves.toBeDefined();
    await expect(close({ date: "2027-04-01" })).resolves.toBeDefined();
  });

  it("needs a Branch for a Branch's own closed date", async () => {
    expect(await refusal(close({ kind: "branch", date: "2027-04-02" }))).toMatchObject({ code: "23514" });
  });
});

describe("booking hold", () => {
  it("is required while Tentative and kept as history after", async () => {
    const org = await makeOrg(pg.db);
    const booking = await makeBooking(pg.db, org);
    const hold = new Date("2026-12-12T01:15:00Z");
    expect(
      await refusal(
        pg.db.update(s.booking).set({ status: "tentative", holdExpiresAt: null }).where(eq(s.booking.id, booking.id)),
      ),
    ).toMatchObject({ code: "23514" });
    await pg.db.update(s.booking).set({ status: "tentative", holdExpiresAt: hold }).where(eq(s.booking.id, booking.id));
    await expect(
      pg.db.update(s.booking).set({ status: "released" }).where(eq(s.booking.id, booking.id)),
    ).resolves.toBeDefined();
  });
});

describe("points", () => {
  let customerId: string;
  let companyId: string;
  beforeAll(async () => {
    const org = await makeOrg(pg.db);
    companyId = org.company.id;
    customerId = (await makeCustomer(pg.db)).id;
  });

  const lot = (over: Partial<typeof s.pointsLot.$inferInsert> = {}) =>
    pg.db
      .insert(s.pointsLot)
      .values({
        customerId,
        companyId,
        category: "job_payment",
        amount: 300,
        remaining: 300,
        earnedAt: new Date("2026-12-12T04:00:00Z"),
        availableAt: new Date("2026-12-19T04:00:00Z"),
        expiresAt: new Date("2028-12-12T04:00:00Z"),
        qualifying: true,
        status: "pending",
        sourceKey: sourceKey(),
        ...over,
      })
      .returning();

  const movement = (over: Partial<typeof s.pointsMovement.$inferInsert> = {}) =>
    pg.db
      .insert(s.pointsMovement)
      .values({
        customerId,
        type: "earn",
        category: "job_payment",
        points: 300,
        balanceAfter: 300,
        companyId,
        at: new Date("2026-12-12T04:00:00Z"),
        sourceKey: sourceKey(),
        ...over,
      })
      .returning();

  it("keeps a Lot's remaining between 0 and its amount", async () => {
    await expect(lot({ remaining: 0 })).resolves.toBeDefined();
    expect(await refusal(lot({ remaining: 301 }))).toMatchObject({ code: "23514" });
    expect(await refusal(lot({ remaining: -1 }))).toMatchObject({ code: "23514" });
  });

  it("makes a retry with the same source_key a duplicate, for Lots and movements", async () => {
    const key = sourceKey();
    await lot({ sourceKey: key });
    expect(await refusal(lot({ sourceKey: key }))).toMatchObject({ code: "23505" });
    await movement({ sourceKey: key });
    expect(await refusal(movement({ sourceKey: key }))).toMatchObject({ code: "23505" });
  });

  it("never lets the app change or delete a movement", async () => {
    const [row] = await movement();
    const lotRow = (await lot())[0]!;
    await pg.db.insert(s.pointsMovementLot).values({ movementId: row!.id, lotId: lotRow.id, points: 300 });
    for (const sql of [
      "UPDATE points_movement SET points = 1",
      "DELETE FROM points_movement",
      "UPDATE points_movement_lot SET points = 1",
      "DELETE FROM points_movement_lot",
    ]) {
      expect(await refusal(pg.appPool.query(sql))).toMatchObject({ code: "42501" });
    }
  });

  it("holds Points in steps of 20, at least 100", async () => {
    const hold = (points: number) =>
      pg.db
        .insert(s.pointsHold)
        .values({ customerId, points, expiresAt: new Date("2026-12-12T04:15:00Z"), status: "held" });
    await expect(hold(120)).resolves.toBeDefined();
    expect(await refusal(hold(80))).toMatchObject({ code: "23514" });
    expect(await refusal(hold(110))).toMatchObject({ code: "23514" });
  });
});

describe("identity", () => {
  const login = (over: Partial<typeof s.login.$inferInsert>) =>
    pg.db
      .insert(s.login)
      .values({ uiLanguage: "en", ...over })
      .returning();

  it("gives one phone to one Customer, written as E.164", async () => {
    const phone = fakePhone();
    await makeCustomer(pg.db, { phone });
    expect(await refusal(makeCustomer(pg.db, { phone }))).toMatchObject({ code: "23505" });
    expect(await refusal(makeCustomer(pg.db, { phone: "011-0000 1234" }))).toMatchObject({ code: "23514" });
  });

  it("needs a Login to have a phone or an email", async () => {
    expect(await refusal(login({}))).toMatchObject({ code: "23514" });
  });

  it("gives an email to one Login, whatever the letter case", async () => {
    await login({ email: "siew.test@example.com" });
    expect(await refusal(login({ email: "Siew.Test@Example.com" }))).toMatchObject({ code: "23505" });
  });

  it("keeps a Login's phone equal to its Customer's, even when the Customer's phone changes", async () => {
    const customer = await makeCustomer(pg.db);
    expect(await refusal(login({ customerId: customer.id, phone: fakePhone() }))).toMatchObject({ code: "23503" });
    expect(await refusal(login({ customerId: customer.id, email: "no.phone@example.com" }))).toMatchObject({
      code: "23514",
    });

    const [row] = await login({ customerId: customer.id, phone: customer.phone });
    expect(await refusal(login({ customerId: customer.id, phone: customer.phone }))).toMatchObject({ code: "23505" });

    const newPhone = fakePhone();
    await pg.db.update(s.customer).set({ phone: newPhone }).where(eq(s.customer.id, customer.id));
    const [after] = await pg.db.select().from(s.login).where(eq(s.login.id, row!.id));
    expect(after!.phone).toBe(newPhone);
  });

  it("ties Branch staff to a Branch, and the Owner and Sales to none", async () => {
    const org = await makeOrg(pg.db);
    await expect(
      login({ email: "fd.test@example.com", staffRole: "front_desk", staffBranchId: org.branch.id }),
    ).resolves.toBeDefined();
    expect(await refusal(login({ email: "dt.test@example.com", staffRole: "detailer" }))).toMatchObject({
      code: "23514",
    });
    expect(
      await refusal(login({ email: "sl.test@example.com", staffRole: "sales", staffBranchId: org.branch.id })),
    ).toMatchObject({ code: "23514" });
  });

  it("refuses a referral to yourself", async () => {
    const customer = await makeCustomer(pg.db);
    expect(
      await refusal(
        pg.db.insert(s.referral).values({
          referrerCustomerId: customer.id,
          newCustomerId: customer.id,
          capturedVia: "link",
          status: "waiting_first_job",
        }),
      ),
    ).toMatchObject({ code: "23514" });
  });
});
