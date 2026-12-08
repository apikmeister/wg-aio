import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { createCacheRefresher } from "../src/cache.js";
import { freshIp, json } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { fakePhone, makeCustomer } from "./fixtures.js";
import { config } from "./support.js";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
const t = gatedApp(pg, () => ({ cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }) }));
const { ids, staff, ownManager, auditFor, giveLots, giveVoucher } = billingWorld(pg, t);

type Listing = { id: string; status: string; priceSen: number; vehicle: { make: string; model: string } };
type Status = (typeof s.listing.$inferInsert)["status"];

const LISTINGS_TAGS = ["listings:en", "listings:ms", "listings:zh-CN"];

// made-up Stock, written straight in: Listings are created outside these APIs
async function makeListing(over: { priceSen?: number; status?: Status; model?: string } = {}) {
  const [car] = await pg.db
    .insert(s.vehicle)
    .values({
      make: "Mercedes-Benz",
      model: over.model ?? "C200 Avantgarde",
      year: 2021,
      colour: "Obsidian Black",
      sizeClass: "M",
      isStock: true,
    })
    .returning();
  const [row] = await pg.db
    .insert(s.listing)
    .values({
      vehicleId: car!.id,
      priceSen: over.priceSen ?? 16_880_000,
      description: { en: "2021 Mercedes-Benz C200 Avantgarde, Obsidian Black, 38,000 km." },
      body: "Sedan",
      transmission: "Automatic",
      mileageKm: 38000,
      status: over.status ?? "available",
      published: true,
    })
    .returning();
  return row!;
}

const listings = async (who: Cookie, query = "") => {
  const res = await t.get("admin", `/api/admin/showroom/listings${query}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ listings: Listing[] }>(res)).listings;
};

const setStatus = (id: string, status: string, who: Cookie = staff.sales) =>
  t.post("admin", `/api/admin/showroom/listings/${id}/status`, { cookie: who.cookie, body: { status } });

describe("Listings", () => {
  it("lists Stock, filtered by status", async () => {
    const c200 = await makeListing();
    const glc = await makeListing({ model: "GLC 300 4MATIC", status: "reserved", priceSen: 22_800_000 });
    const available = await listings(staff.sales, "?status=available");
    expect(available.map((l) => l.id)).toContain(c200.id);
    expect(available.map((l) => l.id)).not.toContain(glc.id);
    expect(available.find((l) => l.id === c200.id)).toMatchObject({
      status: "available",
      priceSen: 16_880_000,
      vehicle: { make: "Mercedes-Benz", model: "C200 Avantgarde" },
    });
    expect((await listings(staff.owner)).map((l) => l.id)).toEqual(expect.arrayContaining([c200.id, glc.id]));
  });

  it("lets Sales reserve a car and put it back, refreshing the public Listings each time", async () => {
    const car = await makeListing();
    const before = web.calls.length;
    const res = await setStatus(car.id, "reserved");
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: car.id, status: "reserved" });
    expect((await listings(staff.sales, "?status=reserved")).map((l) => l.id)).toContain(car.id);
    expect((await setStatus(car.id, "draft")).status).toBe(200);
    expect(web.calls.slice(before).map((c) => c.body)).toEqual([{ tags: LISTINGS_TAGS }, { tags: LISTINGS_TAGS }]);
  });

  it("only sells a car through a sale, and never changes a sold one", async () => {
    const car = await makeListing();
    const sold = await makeListing({ status: "sold" });
    const asSold = await setStatus(car.id, "sold");
    expect(asSold.status).toBe(400);
    const res = await setStatus(sold.id, "available");
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/listing-sold");
  });
});

type Enquiry = {
  id: string;
  listing: { id: string; title: string; status: string };
  name: string;
  phone: string;
  wantsTestDrive: boolean;
  customerId: string | null;
  status: string;
};

const enquire = (body: Record<string, unknown>, ip = freshIp()) =>
  t.post("root", "/api/public/enquiries", { body, ip });

const enquiries = async (who: Cookie, query = "") => {
  const res = await t.get("admin", `/api/admin/showroom/enquiries${query}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ enquiries: Enquiry[] }>(res)).enquiries;
};

describe("public Enquiries", () => {
  it("takes a test-drive request from the public site, linked to the Customer whose phone it is", async () => {
    const car = await makeListing();
    const known = await makeCustomer(pg.db, { name: "Rajesh Kumar" });
    // typed the way people write it: 011-0000 1234
    const local = `0${known.phone.slice(3, 5)}-${known.phone.slice(5, 9)} ${known.phone.slice(9)}`;
    const res = await enquire({ listingId: car.id, name: "Rajesh", phone: local, wantsTestDrive: true });
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ name: "Rajesh" });
    const mine = (await enquiries(staff.sales, "?status=open")).filter((e) => e.listing.id === car.id);
    expect(mine).toEqual([
      expect.objectContaining({
        listing: { id: car.id, title: "2021 Mercedes-Benz C200 Avantgarde", status: "available" },
        name: "Rajesh",
        phone: known.phone,
        wantsTestDrive: true,
        customerId: known.id,
        status: "open",
      }),
    ]);
  });

  it("leaves a stranger's Enquiry unlinked", async () => {
    const car = await makeListing();
    const res = await enquire({ listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false });
    expect(res.status).toBe(201);
    expect((await enquiries(staff.owner)).find((e) => e.listing.id === car.id)).toMatchObject({ customerId: null });
  });

  it("refuses a phone that isn't a Malaysian mobile, a car that's sold or a draft, and bad input", async () => {
    const car = await makeListing();
    for (const phone of ["+6531234567", "03-1234 5678", "not a phone", "+60 11-0000"]) {
      const res = await enquire({ listingId: car.id, name: "Nurul", phone, wantsTestDrive: false });
      expect(res.status, phone).toBe(422);
      expect(await problemType(res)).toBe("/problems/invalid-phone");
    }
    for (const status of ["sold", "draft"] as const) {
      const gone = await makeListing({ status });
      const res = await enquire({ listingId: gone.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: true });
      expect(res.status, status).toBe(status === "sold" ? 422 : 404);
    }
    const extra = await enquire({ listingId: car.id, name: "N", phone: fakePhone(), wantsTestDrive: true, x: 1 });
    expect(extra.status).toBe(400);
    expect((await enquire({ listingId: car.id, name: "", phone: fakePhone(), wantsTestDrive: true })).status).toBe(400);
    expect((await enquiries(staff.sales)).filter((e) => e.listing.id === car.id)).toEqual([]);
  });

  it("is limited per phone and per client IP", async () => {
    const car = await makeListing();
    const phone = fakePhone();
    const send = (ip: string, to = phone) =>
      enquire({ listingId: car.id, name: "Nurul", phone: to, wantsTestDrive: false }, ip);
    for (let i = 0; i < 3; i++) expect((await send(freshIp())).status).toBe(201);
    const perPhone = await send(freshIp());
    expect(perPhone.status).toBe(429);
    expect(Number(perPhone.headers.get("retry-after"))).toBeGreaterThan(0);

    const ip = freshIp();
    for (let i = 0; i < 10; i++) expect((await send(ip, fakePhone())).status).toBe(201);
    expect((await send(ip, fakePhone())).status).toBe(429);
    expect((await send(freshIp(), fakePhone())).status).toBe(201);
  });

  it("is taken only from the public site", async () => {
    const car = await makeListing();
    const body = { listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false };
    for (const site of ["club", "admin"] as const) {
      expect((await t.post(site, "/api/public/enquiries", { body, ip: freshIp() })).status, site).toBe(403);
    }
  });
});

describe("Enquiries", () => {
  it("lets Sales close an open Enquiry, once", async () => {
    const car = await makeListing();
    await enquire({ listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: true });
    const [open] = (await enquiries(staff.sales, "?status=open")).filter((e) => e.listing.id === car.id);
    const close = () =>
      t.post("admin", `/api/admin/showroom/enquiries/${open!.id}/close`, { cookie: staff.sales.cookie });
    const res = await close();
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: open!.id, status: "closed" });
    expect((await enquiries(staff.sales, "?status=open")).map((e) => e.id)).not.toContain(open!.id);
    expect((await enquiries(staff.sales, "?status=closed")).map((e) => e.id)).toContain(open!.id);
    const again = await close();
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/enquiry-closed");
  });
});

const lookUp = (phone: string, who: Cookie = staff.sales) =>
  t.post("admin", "/api/admin/showroom/buyer-lookup", { cookie: who.cookie, body: { phone } });

const createCustomer = (body: Record<string, unknown>, who: Cookie = staff.sales) =>
  t.post("admin", "/api/admin/customers", { cookie: who.cookie, body });

// a RM1,000-off-your-next-car Voucher, the kind usable at Wheelersgate Automotives
const carVoucher = (customerId: string, valueSen = 100_000) =>
  giveVoucher(customerId, { companyId: ids.automotives, covers: { valueSen } });

describe("finding the buyer", () => {
  it("shows Sales only the limited view: name, phone, spendable Points, car Vouchers and cars bought", async () => {
    const buyer = await makeCustomer(pg.db, { name: "Ahmad Rizal", tier: "gold" });
    await giveLots(buyer.id, [
      { points: 3460, expires: "2028-01-15" },
      { points: 500, expires: "2028-03-01", status: "pending" },
    ]);
    const forCar = await carVoucher(buyer.id);
    await giveVoucher(buyer.id, { covers: { valueSen: 2000 } });
    const res = await lookUp(buyer.phone);
    expect(res.status).toBe(200);
    const body = await json<{ status: string; customer: Record<string, unknown> }>(res);
    expect(body).toEqual({
      status: "found",
      customer: {
        id: buyer.id,
        name: "Ahmad Rizal",
        phone: buyer.phone,
        spendablePoints: 3460,
        pointsDebt: false,
        vouchers: [
          { id: forCar.id, name: { en: "RM20 off" }, valueSen: 100_000, expiresAt: forCar.expiresAt.toISOString() },
        ],
        carsBought: [],
      },
    });
    expect(await auditFor(buyer.id, "customer.view")).toEqual([
      expect.objectContaining({ actor_login_id: staff.sales.id, after: { via: "showroom" } }),
    ]);
  });

  it("says not_found for a phone nobody has, and Sales creates the buyer", async () => {
    const phone = fakePhone();
    const missing = await lookUp(phone);
    expect(missing.status).toBe(200);
    expect(await json(missing)).toEqual({ status: "not_found" });

    const made = await createCustomer({ phone, name: "Tan Mei Ling", messageLanguage: "zh-CN" });
    expect(made.status).toBe(201);
    const created = await json<{ id: string }>(made);
    expect(created).toEqual({
      id: expect.any(String),
      name: "Tan Mei Ling",
      phone,
      messageLanguage: "zh-CN",
      tier: "silver",
    });
    expect(await auditFor(created.id, "customer.create")).toEqual([
      expect.objectContaining({ actor_login_id: staff.sales.id, after: { via: "admin", messageLanguage: "zh-CN" } }),
    ]);
    expect(await json(await lookUp(phone))).toMatchObject({
      status: "found",
      customer: { id: created.id, spendablePoints: 0, vouchers: [], carsBought: [] },
    });

    const again = await createCustomer({ phone, name: "Someone Else", messageLanguage: "en" }, staff.desk);
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/customer-exists");
  });

  it("flags Points Debt, which leaves nothing to spend", async () => {
    const buyer = await makeCustomer(pg.db);
    await pg.db.update(s.customer).set({ pointsBalance: -300 }).where(eq(s.customer.id, buyer.id));
    expect(await json(await lookUp(buyer.phone))).toMatchObject({
      customer: { spendablePoints: 0, pointsDebt: true },
    });
  });
});
