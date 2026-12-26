import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { createCacheRefresher } from "../src/cache.js";
import { freshIp, json, makeStaff, overHttp, signInByOtp, signInStaff } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { fakePhone, LISTINGS_TAGS, makeCustomer, makeListing } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";
import { config } from "./support.js";
import { priceChange } from "../src/showroom/specs.js";
import { DAY, mytDay } from "../src/time.js";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
const bucket = useStorage();
const t = gatedApp(pg, () => ({
  cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }),
  storage: bucket.storage,
}));
const { ids, staff, auditFor, giveLots, giveVoucher, makeClubCustomer } = billingWorld(pg, t);
const { inbox, pointsOf, tierOf } = overHttp(t);

type Listing = { id: string; status: string; priceSen: number; vehicle: { make: string; model: string } };

const publicCar = async (id: string) => {
  const res = await t.get("root", `/api/public/listings/${id}`);
  return res.status === 200 ? json<{ status: string; priceSen: number; photos: unknown[] }>(res) : res.status;
};

const publicIds = async () =>
  (await json<{ listings: { id: string }[] }>(await t.get("root", "/api/public/listings"))).listings.map((l) => l.id);

const listings = async (who: Cookie, query = "") => {
  const res = await t.get("admin", `/api/admin/showroom/listings${query}`, { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ listings: Listing[] }>(res)).listings;
};

const setStatus = (id: string, status: string, who: Cookie = staff.sales) =>
  t.post("admin", `/api/admin/showroom/listings/${id}/status`, { cookie: who.cookie, body: { status } });

describe("Listings", () => {
  it("lists Stock, filtered by status", async () => {
    const c200 = await makeListing(pg.db);
    const glc = await makeListing(pg.db, { model: "GLC 300 4MATIC", status: "reserved", priceSen: 22_800_000 });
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
    const car = await makeListing(pg.db);
    const before = web.calls.length;
    const res = await web.lookDuring(
      () => publicCar(car.id),
      () => setStatus(car.id, "reserved"),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: car.id, status: "reserved" });
    expect((await listings(staff.sales, "?status=reserved")).map((l) => l.id)).toContain(car.id);
    const drafted = await web.lookDuring(
      () => publicCar(car.id),
      () => setStatus(car.id, "draft"),
    );
    expect(drafted.status).toBe(200);
    expect(web.calls.slice(before).map((c) => [c.body, c.seen])).toEqual([
      [{ tags: LISTINGS_TAGS }, expect.objectContaining({ status: "reserved" })],
      [{ tags: LISTINGS_TAGS }, 404],
    ]);
  });

  it("takes a draft off the public site, so it gets no Enquiries, and puts it back when it's for sale", async () => {
    const car = await makeListing(pg.db);
    const ask = () => enquire({ listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: true });
    const drafted = await setStatus(car.id, "draft");
    expect(await json(drafted)).toMatchObject({ status: "draft", published: false });
    expect((await ask()).status).toBe(404);
    expect((await listings(staff.sales, "?status=draft")).find((l) => l.id === car.id)).toMatchObject({
      published: false,
    });
    const back = await setStatus(car.id, "reserved");
    expect(await json(back)).toMatchObject({ status: "reserved", published: true });
    expect((await ask()).status).toBe(201);
  });

  it("only sells a car through a sale, and never changes a sold one", async () => {
    const car = await makeListing(pg.db);
    const sold = await makeListing(pg.db, { status: "sold" });
    const asSold = await setStatus(car.id, "sold");
    expect(asSold.status).toBe(400);
    const res = await setStatus(sold.id, "available");
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/listing-sold");
  });
});

type AdminListing = Listing & { published: boolean; photos: { id: string; url: string; expiresAt: string }[] };

// a 2022 Honda Civic as Sales types it in
const newCar = (over: Record<string, unknown> = {}) => ({
  vehicle: { make: "Honda", model: "Civic 1.5 TC", year: 2022, colour: "Platinum White", sizeClass: "M" },
  priceSen: 13_880_000,
  description: {
    en: "2022 Honda Civic 1.5 TC, one owner, 21,000 km.",
    ms: "2022 Honda Civic 1.5 TC, seorang pemilik.",
  },
  body: "sedan",
  transmission: "automatic",
  mileageKm: 21_000,
  ...over,
});

const NOTHING_GIVEN = {
  variant: null,
  condition: "used",
  registeredYear: null,
  engineCc: null,
  powerHp: null,
  fuel: null,
  gears: null,
  drive: null,
  seats: null,
  doors: null,
  owners: null,
  serviceHistory: null,
  warrantyUntil: null,
  importCountry: null,
  auctionGrade: null,
  features: [],
  featuresOther: null,
};

const MACAN_SPECS = {
  ...NOTHING_GIVEN,
  variant: "2.0 PDK",
  condition: "recond",
  registeredYear: 2022,
  engineCc: 1984,
  powerHp: 252,
  fuel: "petrol",
  gears: 7,
  drive: "awd",
  seats: 5,
  doors: 5,
  owners: 0,
  serviceHistory: "full",
  warrantyUntil: "2027-12-31",
  importCountry: "JP",
  auctionGrade: "4.5",
  features: ["reverse_camera", "sunroof", "apple_carplay"],
  featuresOther: { en: "Sport Chrono package", ms: "Pakej Sport Chrono" },
};

const createListing = (body: unknown, who: Cookie = staff.sales) =>
  t.post("admin", "/api/admin/showroom/listings", { cookie: who.cookie, body });

const editListing = (id: string, body: unknown, who: Cookie = staff.sales) =>
  t.patch("admin", `/api/admin/showroom/listings/${id}`, { cookie: who.cookie, body });

const askUpload = (ownerId: string, bytes: number, who: Cookie = staff.sales) =>
  t.post("admin", "/api/admin/uploads", {
    cookie: who.cookie,
    body: { purpose: "listing", ownerId, contentType: "image/jpeg", bytes },
  });

describe("managing Listings", () => {
  it("adds a car as a draft, off the public site, audited, and refreshes the public Listings", async () => {
    const before = web.calls.length;
    const res = await createListing(newCar());
    expect(res.status).toBe(201);
    const made = await json<AdminListing>(res);
    expect(made).toEqual({
      id: expect.any(String),
      status: "draft",
      published: false,
      priceSen: 13_880_000,
      wasPriceSen: null,
      priceCutOn: null,
      daysListed: null,
      description: newCar().description,
      body: "sedan",
      transmission: "automatic",
      mileageKm: 21_000,
      vehicle: {
        id: expect.any(String),
        make: "Honda",
        model: "Civic 1.5 TC",
        year: 2022,
        colour: "Platinum White",
        sizeClass: "M",
      },
      specs: NOTHING_GIVEN,
      photos: [],
    });
    expect(web.calls.slice(before).map((c) => c.body)).toEqual([{ tags: LISTINGS_TAGS }]);
    expect((await listings(staff.sales, "?status=draft")).map((l) => l.id)).toContain(made.id);
    expect(await auditFor(made.id, "listing.create")).toEqual([
      expect.objectContaining({ actor_login_id: staff.sales.id, after: expect.objectContaining({ status: "draft" }) }),
    ]);
    const ask = { listingId: made.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: true };
    expect((await enquire(ask)).status).toBe(404);
  });

  it("can put a new car straight up for sale", async () => {
    const before = web.calls.length;
    const res = await web.lookDuring(publicIds, () => createListing(newCar({ status: "available" }), staff.owner));
    expect(res.status).toBe(201);
    const made = await json<AdminListing>(res);
    expect(made).toMatchObject({ status: "available", published: true });
    expect(web.calls.slice(before).map((c) => [c.body, c.seen])).toEqual([
      [{ tags: LISTINGS_TAGS }, expect.arrayContaining([made.id])],
    ]);
    const ask = { listingId: made.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false };
    expect((await enquire(ask)).status).toBe(201);
  });

  it("edits a car's price and details, audited with what changed, and refreshes the public Listings", async () => {
    const car = await json<AdminListing>(await createListing(newCar({ status: "available" })));
    const before = web.calls.length;
    const res = await web.lookDuring(
      () => publicCar(car.id),
      () =>
        editListing(car.id, {
          priceSen: 13_580_000,
          mileageKm: 21_400,
          vehicle: { colour: "Meteoroid Grey" },
        }),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      id: car.id,
      status: "available",
      priceSen: 13_580_000,
      mileageKm: 21_400,
      transmission: "automatic",
      vehicle: { make: "Honda", colour: "Meteoroid Grey" },
    });
    expect(web.calls.slice(before).map((c) => [c.body, c.seen])).toEqual([
      [{ tags: LISTINGS_TAGS }, expect.objectContaining({ priceSen: 13_580_000, colour: "Meteoroid Grey" })],
    ]);
    expect(await auditFor(car.id, "listing.edit")).toEqual([
      expect.objectContaining({
        actor_login_id: staff.sales.id,
        after: { priceSen: 13_580_000, mileageKm: 21_400, vehicle: { colour: "Meteoroid Grey" } },
      }),
    ]);
    expect((await listings(staff.sales)).find((l) => l.id === car.id)).toMatchObject({ priceSen: 13_580_000 });
  });

  it("dates a car's first day on the public site and its price cuts on the Demo Clock", async () => {
    const { now } = await json<{ now: string }>(await t.get("root", "/api/public/clock"));
    const car = await json<AdminListing>(await createListing(newCar()));
    await editListing(car.id, { priceSen: 13_500_000 });
    expect((await setStatus(car.id, "available")).status).toBe(200);
    type Dated = { listedAt: string | null; wasPriceSen: number | null; priceCutAt: string | null; priceSen: number };
    const seen = async () => (await publicCar(car.id)) as unknown as Dated;
    // a draft's price changes aren't a drop anyone saw
    expect(await seen()).toMatchObject({ listedAt: now, wasPriceSen: null, priceCutAt: null });
    await setStatus(car.id, "reserved");
    await setStatus(car.id, "available");
    expect((await seen()).listedAt).toBe(now);

    await editListing(car.id, { priceSen: 13_200_000 });
    expect(await seen()).toMatchObject({ priceSen: 13_200_000, wasPriceSen: 13_500_000, priceCutAt: now });
    await editListing(car.id, { priceSen: 12_900_000 });
    expect(await seen()).toMatchObject({ priceSen: 12_900_000, wasPriceSen: 13_500_000 });
    expect((await listings(staff.sales)).find((l) => l.id === car.id)).toMatchObject({
      wasPriceSen: 13_500_000,
      priceCutOn: mytDay(new Date(now)),
      daysListed: 0,
    });
    await editListing(car.id, { mileageKm: 21_300 });
    expect((await seen()).wasPriceSen).toBe(13_500_000);
    await editListing(car.id, { priceSen: 13_000_000 });
    expect(await seen()).toMatchObject({ wasPriceSen: null, priceCutAt: null });
  });

  it("starts a fresh drop once the last cut stops showing", () => {
    const now = new Date(myt("2026-12-12 10:00"));
    const cut = (daysAgo: number) => ({
      priceSen: 900,
      wasPriceSen: 1000,
      priceCutAt: new Date(now.getTime() - daysAgo * DAY),
    });
    expect(priceChange(cut(29), 800, now)).toEqual({ wasPriceSen: 1000, priceCutAt: now });
    expect(priceChange(cut(30), 800, now)).toEqual({ wasPriceSen: 900, priceCutAt: now });
    expect(priceChange(cut(5), 900, now)).toEqual({});
    expect(priceChange(cut(5), undefined, now)).toEqual({});
  });

  it("keeps a car's full specs and shows them on the public site", async () => {
    const res = await createListing(newCar({ status: "available", body: "suv", specs: MACAN_SPECS }));
    expect(res.status).toBe(201);
    const car = await json<AdminListing & { specs: unknown }>(res);
    expect(car.specs).toEqual(MACAN_SPECS);
    expect(await publicCar(car.id)).toMatchObject({
      title: "2022 Honda Civic 1.5 TC 2.0 PDK",
      make: "Honda",
      year: 2022,
      body: "suv",
      description: newCar().description,
      specs: MACAN_SPECS,
      photos: [],
      finance: { rateBp: expect.any(Number), downPct: expect.any(Number), years: expect.any(Number) },
    });

    const edited = await editListing(car.id, { specs: { seats: 4, features: [] } });
    expect(edited.status).toBe(200);
    expect((await json<{ specs: unknown }>(edited)).specs).toEqual({ ...MACAN_SPECS, seats: 4, features: [] });
    expect(await auditFor(car.id, "listing.edit")).toEqual([
      expect.objectContaining({ after: { specs: { seats: 4, features: [] } } }),
    ]);
  });

  it("keeps an import country and auction grade for a recond car only", async () => {
    for (const specs of [{ importCountry: "JP" }, { condition: "used", auctionGrade: "4" }]) {
      const res = await createListing(newCar({ specs }));
      expect(res.status, JSON.stringify(specs)).toBe(422);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    const recond = await json<AdminListing>(await createListing(newCar({ specs: MACAN_SPECS })));
    const res = await editListing(recond.id, { specs: { condition: "used" } });
    expect(res.status).toBe(422);
    expect((await json<{ errors: { path: string }[] }>(res)).errors.map((e) => e.path)).toEqual([
      "specs.importCountry",
      "specs.auctionGrade",
    ]);
    const used = await editListing(recond.id, {
      specs: { condition: "used", importCountry: null, auctionGrade: null },
    });
    expect(used.status).toBe(200);
    expect((await json<{ specs: { condition: string } }>(used)).specs.condition).toBe("used");
  });

  it("keeps every change to a car when the public site can't be refreshed", async () => {
    await web.failing(async () => {
      const made = await createListing(newCar({ status: "available" }));
      expect(made.status).toBe(201);
      const car = await json<AdminListing>(made);
      expect((await editListing(car.id, { priceSen: 12_990_000 })).status).toBe(200);
      expect((await setStatus(car.id, "reserved")).status).toBe(200);
      expect(await publicCar(car.id)).toMatchObject({ status: "reserved", priceSen: 12_990_000 });
    });
  });

  it("never edits a sold car, and refuses input the contract doesn't allow", async () => {
    const sold = await makeListing(pg.db, { status: "sold" });
    const res = await editListing(sold.id, { priceSen: 1_000_000 });
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/listing-sold");
    expect((await editListing(crypto.randomUUID(), { priceSen: 1_000_000 })).status).toBe(404);

    const car = await makeListing(pg.db);
    const bad: unknown[] = [
      {},
      { priceSen: -1 },
      { priceSen: 99.5 },
      { status: "sold" },
      { published: true },
      { vehicle: { year: 1800 } },
      { vehicle: { owner: "x" } },
      { description: { en: "" } },
      { description: { fr: "Voiture" } },
      { body: "" },
      { body: "Sedan" },
      { transmission: "CVT" },
      { specs: { condition: "brand new" } },
      { specs: { features: ["jetpack"] } },
      { specs: { features: ["sunroof", "sunroof"] } },
      { specs: { importCountry: "Japan" } },
      { specs: { gears: 0 } },
      { specs: { warrantyUntil: "next year" } },
      { specs: { featuresOther: { en: "" } } },
    ];
    for (const body of bad) {
      const r = await editListing(car.id, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(await problemType(r)).toBe("/problems/validation");
    }
    const newBad: unknown[] = [
      newCar({ vehicle: undefined }),
      newCar({ status: "sold" }),
      newCar({ priceSen: 0 }),
      newCar({ mileageKm: -5 }),
      newCar({ vehicle: { ...newCar().vehicle, sizeClass: "XXL" } }),
      newCar({ published: true }),
    ];
    for (const body of newBad) {
      expect((await createListing(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await auditFor(car.id, "listing.edit")).toEqual([]);
  });

  it("takes photos of a car through the uploads, shows them on the Listing and refreshes the public Listings", async () => {
    const car = await makeListing(pg.db);
    const file = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#222" } })
      .jpeg()
      .toBuffer();
    const asked = await askUpload(car.id, file.length);
    expect(asked.status).toBe(201);
    const presigned = await json<{ uploadId: string; url: string; fields: Record<string, string> }>(asked);
    expect((await postToBucket(presigned, file)).status).toBe(204);
    const before = web.calls.length;
    const done = await web.lookDuring(
      () => publicCar(car.id),
      () => t.post("admin", `/api/admin/uploads/${presigned.uploadId}/complete`, { cookie: staff.sales.cookie }),
    );
    expect(done.status).toBe(201);
    const photo = await json<{ id: string }>(done);
    expect(photo).toMatchObject({ purpose: "listing", ownerId: car.id, width: 1600, height: 800 });
    expect(web.calls.slice(before).map((c) => [c.body, c.seen])).toEqual([
      [{ tags: LISTINGS_TAGS }, expect.objectContaining({ photos: [expect.objectContaining({ id: photo.id })] })],
    ]);

    const shown = (await listings(staff.owner)).find((l) => l.id === car.id) as AdminListing;
    expect(shown.photos).toEqual([{ id: photo.id, url: expect.any(String), expiresAt: expect.any(String) }]);
    expect((await fetch(shown.photos[0]!.url)).status).toBe(200);
    const link = (who: Cookie) => t.get("admin", `/api/admin/photos/${photo.id}/link`, { cookie: who.cookie });
    expect((await link(staff.sales)).status).toBe(200);
    expect((await link(staff.desk)).status).toBe(403);
    expect((await askUpload(car.id, file.length, staff.desk)).status).toBe(403);

    const onSite = await json<{ photos: { id: string; url: string }[] }>(
      await t.get("root", `/api/public/listings/${car.id}`),
    );
    expect(onSite.photos).toEqual([{ id: photo.id, url: `/api/public/listings/${car.id}/photos/${photo.id}` }]);
    const sent = await t.get("root", onSite.photos[0]!.url);
    expect(sent.status).toBe(302);
    expect((await fetch(sent.headers.get("location")!)).status).toBe(200);
    expect((await t.get("root", `/api/public/listings/${car.id}/photos/${crypto.randomUUID()}`)).status).toBe(404);
    await setStatus(car.id, "draft");
    expect((await t.get("root", onSite.photos[0]!.url)).status).toBe(404);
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
    const car = await makeListing(pg.db);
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

  it("dates the Enquiry on the Demo Clock, so Sales see it in the same day as everything else", async () => {
    const car = await makeListing(pg.db);
    const { now } = await json<{ now: string }>(await t.get("root", "/api/public/clock"));
    await enquire({ listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false });
    const [mine] = await pg.db.select().from(s.enquiry).where(eq(s.enquiry.listingId, car.id));
    expect(Math.abs(mine!.createdAt.getTime() - Date.parse(now))).toBeLessThan(60_000);
  });

  it("leaves a stranger's Enquiry unlinked", async () => {
    const car = await makeListing(pg.db);
    const res = await enquire({ listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false });
    expect(res.status).toBe(201);
    expect((await enquiries(staff.owner)).find((e) => e.listing.id === car.id)).toMatchObject({ customerId: null });
  });

  it("refuses a phone that isn't a Malaysian mobile, a car that's sold or a draft, and bad input", async () => {
    const car = await makeListing(pg.db);
    for (const phone of ["+6531234567", "03-1234 5678", "not a phone", "+60 11-0000"]) {
      const res = await enquire({ listingId: car.id, name: "Nurul", phone, wantsTestDrive: false });
      expect(res.status, phone).toBe(422);
      expect(await problemType(res)).toBe("/problems/invalid-phone");
    }
    for (const status of ["sold", "draft"] as const) {
      const gone = await makeListing(pg.db, { status });
      const res = await enquire({ listingId: gone.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: true });
      expect(res.status, status).toBe(status === "sold" ? 422 : 404);
    }
    const extra = await enquire({ listingId: car.id, name: "N", phone: fakePhone(), wantsTestDrive: true, x: 1 });
    expect(extra.status).toBe(400);
    expect((await enquire({ listingId: car.id, name: "", phone: fakePhone(), wantsTestDrive: true })).status).toBe(400);
    expect((await enquiries(staff.sales)).filter((e) => e.listing.id === car.id)).toEqual([]);
  });

  it("is limited per phone and per client IP", async () => {
    const car = await makeListing(pg.db);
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
    const car = await makeListing(pg.db);
    const body = { listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false };
    for (const site of ["club", "admin"] as const) {
      expect((await t.post(site, "/api/public/enquiries", { body, ip: freshIp() })).status, site).toBe(403);
    }
  });
});

describe("Enquiries", () => {
  it("lets Sales close an open Enquiry, once", async () => {
    const car = await makeListing(pg.db);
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

  it("opens a closed Enquiry again, for an undo, and audits both", async () => {
    const car = await makeListing(pg.db);
    await enquire({ listingId: car.id, name: "Hafiz", phone: fakePhone(), wantsTestDrive: false });
    const [open] = (await enquiries(staff.sales, "?status=open")).filter((e) => e.listing.id === car.id);
    const path = (verb: string) => `/api/admin/showroom/enquiries/${open!.id}/${verb}`;
    await t.post("admin", path("close"), { cookie: staff.sales.cookie });
    const reopen = () => t.post("admin", path("reopen"), { cookie: staff.sales.cookie });
    const res = await reopen();
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: open!.id, status: "open" });
    expect((await enquiries(staff.sales, "?status=open")).map((e) => e.id)).toContain(open!.id);
    const again = await reopen();
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/enquiry-open");
    const rows = await pg.db
      .select({ action: s.auditLog.action })
      .from(s.auditLog)
      .where(eq(s.auditLog.targetId, open!.id))
      .orderBy(s.auditLog.id);
    expect(rows.map((r) => r.action)).toEqual(["enquiry.close", "enquiry.reopen"]);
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

type Sold = {
  id: string;
  netSen: number;
  points: number;
  pointsEarned: number;
  pointsAvailableAt: string;
  voucher: { id: string; valueSen: number } | null;
  payments: { method: string; amountSen: number; reference: string }[];
  welcomeVoucher: { id: string; expiresAt: string };
};

// RM168,800: a 20% down payment by bank transfer and the rest financed
const C200_PAID = [
  { method: "bank_transfer", amountSen: 3_376_000, reference: "TT-C200-1" },
  { method: "financing", amountSen: 13_504_000, reference: "LN-C200-2" },
];

type SaleBody = { listingId: string; buyerCustomerId: string; points: number; voucherId?: string; payments?: unknown };

const sell = (body: SaleBody, who: Cookie = staff.sales) =>
  t.post("admin", "/api/admin/showroom/sales", { cookie: who.cookie, body: { payments: C200_PAID, ...body } });

const preview = (body: Omit<SaleBody, "payments">, who: Cookie = staff.sales) =>
  t.post("admin", "/api/admin/showroom/sales/preview", { cookie: who.cookie, body });

describe("recording a car sale", () => {
  it("sells the C200 at full price: 1,688 Automotives Points Pending until 26 Dec, she stays Silver", async () => {
    const car = await makeListing(pg.db);
    const phone = fakePhone();
    const made = await createCustomer({ phone, name: "Tan Mei Ling", messageLanguage: "zh-CN" });
    const tan = await json<{ id: string }>(made);
    const before = web.calls.length;

    const quote = await preview({ listingId: car.id, buyerCustomerId: tan.id, points: 0 });
    expect(quote.status).toBe(200);
    expect(await json(quote)).toMatchObject({ priceSen: 16_880_000, netSen: 16_880_000, pointsToEarn: 1688 });

    const res = await web.lookDuring(
      () => publicCar(car.id),
      () => sell({ listingId: car.id, buyerCustomerId: tan.id, points: 0 }),
    );
    expect(res.status).toBe(201);
    const sale = await json<Sold>(res);
    expect(sale).toMatchObject({
      netSen: 16_880_000,
      points: 0,
      voucher: null,
      pointsEarned: 1688,
      pointsAvailableAt: myt("2026-12-26 08:00"),
      payments: C200_PAID,
      welcomeVoucher: { expiresAt: myt("2027-06-12 08:00") },
    });
    expect(web.calls.slice(before).map((c) => [c.body, c.seen])).toEqual([
      [{ tags: LISTINGS_TAGS }, expect.objectContaining({ status: "sold" })],
    ]);
    expect((await listings(staff.sales, "?status=sold")).map((l) => l.id)).toContain(car.id);
    expect(await json(await lookUp(phone))).toMatchObject({
      customer: {
        carsBought: [{ carSaleId: sale.id, listingId: car.id, title: "2021 Mercedes-Benz C200 Avantgarde" }],
      },
    });

    // the invite, in her language, with the way into WG Club, then her Points
    const told = await inbox(tan.id);
    expect(told.map((m) => [m.event, m.channel, m.language])).toEqual([
      ["points.earned", "whatsapp", "zh-CN"],
      ["club.invite", "whatsapp", "zh-CN"],
    ]);
    expect(told[1]!.body).toContain(`${config.origins.club}/sign-in`);
    expect(told[0]!.body).toBe(
      "您购买的 2021 Mercedes-Benz C200 Avantgarde 获得 1,688 WG Club 积分，可于 26/12/2026 08:00 起使用。",
    );

    const her = await signInByOtp(t, pg.db, phone);
    expect(her.me.customerId).toBe(tan.id);
    const points = await pointsOf(her);
    expect(points).toMatchObject({
      balance: 0,
      spendable: 0,
      pendingTotal: 1688,
      pending: [{ points: 1688, availableAt: myt("2026-12-26 08:00") }],
    });
    expect(points.movements.map((m) => [m.type, m.category, m.points, m.company.name, m.label])).toEqual([
      ["earn", "car_purchase", 1688, "Wheelersgate Automotives", "购车所得"],
    ]);
    expect(await tierOf(her)).toMatchObject({ tier: "silver", qualifying: 1688 });
    const garage = await t.get("club", "/api/club/vehicles", { cookie: her.cookie });
    expect((await json<{ vehicles: { make: string; model: string }[] }>(garage)).vehicles).toEqual([
      expect.objectContaining({ make: "Mercedes-Benz", model: "C200 Avantgarde", ownership: "owned" }),
    ]);
    expect(await auditFor(sale.id, "car_sale.create")).toHaveLength(1);
    expect(await auditFor(sale.welcomeVoucher.id, "voucher.issue")).toHaveLength(1);
  });

  it("takes a Points discount, soonest expiry first, and a car Voucher, and earns only on the money paid", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [
      { points: 2460, expires: "2028-06-01" },
      { points: 1000, expires: "2028-01-15" },
    ]);
    const rm1000 = await carVoucher(m.customerId);
    // RM168,800 - RM100 of Points - RM1,000 Voucher
    const paid = [{ method: "card", amountSen: 16_770_000, reference: "CARD-0001" }];
    const choice = { listingId: car.id, buyerCustomerId: m.customerId, points: 2000, voucherId: rm1000.id };
    expect(await json(await preview(choice))).toMatchObject({
      pointsValueSen: 10_000,
      voucher: { id: rm1000.id, valueSen: 100_000 },
      netSen: 16_770_000,
      pointsToEarn: 1677,
    });
    const res = await sell({ ...choice, payments: paid });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ netSen: 16_770_000, pointsEarned: 1677, points: 2000 });

    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 1460, spendable: 1460, pendingTotal: 1677 });
    expect(points.movements.map((x) => [x.type, x.category, x.points, x.company.name])).toEqual([
      ["earn", "car_purchase", 1677, "Wheelersgate Automotives"],
      ["spend", "car_purchase_discount", -2000, "Wheelersgate Automotives"],
    ]);
    expect(await json(await lookUp(m.phone))).toMatchObject({ customer: { spendablePoints: 1460, vouchers: [] } });
  });

  it("gives the Points rule with the preview, the same one a Job's bill uses", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer();
    const quote = await json(await preview({ listingId: car.id, buyerCustomerId: m.customerId, points: 0 }));
    expect(quote).toMatchObject({ pointsRule: { step: 20, min: 100, senPerPoint: 5 } });
  });

  it("earns with no Tier multiplier, even for a Platinum buyer", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer();
    await pg.db.update(s.customer).set({ tier: "platinum" }).where(eq(s.customer.id, m.customerId));
    const res = await sell({ listingId: car.id, buyerCustomerId: m.customerId, points: 0 });
    expect(await json(res)).toMatchObject({ pointsEarned: 1688 });
    expect((await pointsOf(m)).pendingTotal).toBe(1688);
  });

  it("repays Points Debt first", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer();
    await pg.db.update(s.customer).set({ pointsBalance: -500 }).where(eq(s.customer.id, m.customerId));
    expect((await sell({ listingId: car.id, buyerCustomerId: m.customerId, points: 0 })).status).toBe(201);
    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 0, debt: 0, pendingTotal: 1188 });
    expect(points.movements.map((x) => [x.type, x.points])).toEqual([
      ["debt_repayment", -500],
      ["earn", 1688],
    ]);
  });

  it("moves the buyer up a Tier when the car's Points cross the threshold", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer("en", "gold");
    await giveLots(m.customerId, [{ points: 9000, expires: "2028-01-15" }]);
    expect((await sell({ listingId: car.id, buyerCustomerId: m.customerId, points: 0 })).status).toBe(201);
    expect(await tierOf(m)).toMatchObject({ tier: "platinum", qualifying: 10688 });
  });
});

type MySale = {
  id: string;
  soldAt: string;
  car: { listingId: string; title: string };
  buyer: { id: string; name: string; phone: string };
  netSen: number;
  pointsGiven: number;
  status: string;
  soldBy: { id: string; name: string };
};

const mySales = async (who: Cookie) => {
  const res = await t.get("admin", "/api/admin/showroom/my-sales", { cookie: who.cookie });
  expect(res.status).toBe(200);
  return (await json<{ sales: MySale[] }>(res)).sales;
};

describe("my sales", () => {
  it("shows Sales their own sales, newest first, and the Owner everyone's", async () => {
    const row = await makeStaff(pg.db, "sales", null, { staffDisplayName: "Aisyah Hamid" });
    const aisyah = { id: row.id, cookie: await signInStaff(t, row.email!) };
    const c200 = await makeListing(pg.db);
    const glc = await makeListing(pg.db, { model: "GLC 300 4MATIC", priceSen: 22_800_000 });
    const hers = await makeListing(pg.db);
    const buyer = await makeCustomer(pg.db, { name: "Lim Wei Jie" });
    const sold = async (body: SaleBody, who: Cookie = staff.sales) => {
      const res = await sell(body, who);
      expect(res.status).toBe(201);
      return json<Sold>(res);
    };
    const first = await sold({ listingId: c200.id, buyerCustomerId: buyer.id, points: 0 });
    const second = await sold({
      listingId: glc.id,
      buyerCustomerId: buyer.id,
      points: 0,
      payments: [{ method: "financing", amountSen: 22_800_000, reference: "LN-GLC-1" }],
    });
    const third = await sold({ listingId: hers.id, buyerCustomerId: buyer.id, points: 0 }, aisyah);

    const mine = await mySales(staff.sales);
    expect(mine.map((m) => m.id)).not.toContain(third.id);
    expect(mine.filter((m) => [first.id, second.id].includes(m.id))).toEqual([
      {
        id: second.id,
        soldAt: myt("2026-12-12 08:00"),
        car: { listingId: glc.id, title: "2021 Mercedes-Benz GLC 300 4MATIC" },
        buyer: { id: buyer.id, name: "Lim Wei Jie", phone: buyer.phone },
        netSen: 22_800_000,
        pointsGiven: 2280,
        status: "completed",
        soldBy: { id: staff.sales.id, name: expect.any(String) },
        refund: { leftSen: 22_800_000, open: null, canRaise: true },
      },
      expect.objectContaining({ id: first.id, netSen: 16_880_000, pointsGiven: 1688 }),
    ]);
    expect((await mySales(aisyah)).map((m) => [m.id, m.soldBy])).toEqual([
      [third.id, { id: aisyah.id, name: "Aisyah Hamid" }],
    ]);
    const all = (await mySales(staff.owner)).map((m) => m.id);
    expect(all).toEqual(expect.arrayContaining([first.id, second.id, third.id]));
    expect(all.indexOf(third.id)).toBeLessThan(all.indexOf(first.id));
  });
});

describe("the sale rules", () => {
  // the preview and the sale refuse the same way, and nothing moves
  async function refusedBoth(choice: Omit<SaleBody, "payments">, slug: string) {
    const quoted = await preview(choice);
    expect(quoted.status, `preview ${slug}`).toBe(422);
    expect(await problemType(quoted)).toBe(`/problems/${slug}`);
    const sold = await sell(choice);
    expect(sold.status, `sale ${slug}`).toBe(422);
    expect(await problemType(sold)).toBe(`/problems/${slug}`);
  }

  it("caps the Points discount at RM2,000, in steps of 20 from 100, within what's spendable", async () => {
    const car = await makeListing(pg.db);
    const rich = await makeCustomer(pg.db);
    await giveLots(rich.id, [{ points: 50_000, expires: "2028-06-01" }]);
    const choice = (points: number) => ({ listingId: car.id, buyerCustomerId: rich.id, points });
    const atCap = await preview(choice(40_000));
    expect(atCap.status).toBe(200);
    expect(await json(atCap)).toMatchObject({ pointsValueSen: 200_000, maxPoints: 40_000, spendablePoints: 50_000 });
    await refusedBoth(choice(40_020), "points-over-cap");
    await refusedBoth(choice(110), "points-steps");
    await refusedBoth(choice(80), "points-steps");

    const modest = await makeCustomer(pg.db);
    await giveLots(modest.id, [{ points: 3460, expires: "2028-06-01" }]);
    await refusedBoth({ listingId: car.id, buyerCustomerId: modest.id, points: 3480 }, "not-enough-points");

    const owing = await makeCustomer(pg.db);
    await giveLots(owing.id, [{ points: 400, expires: "2028-06-01" }]);
    await pg.db.update(s.customer).set({ pointsBalance: -100 }).where(eq(s.customer.id, owing.id));
    await refusedBoth({ listingId: car.id, buyerCustomerId: owing.id, points: 100 }, "points-debt");

    expect((await listings(staff.sales, "?status=available")).map((l) => l.id)).toContain(car.id);
    expect(await json(await lookUp(rich.phone))).toMatchObject({ customer: { spendablePoints: 50_000 } });
  });

  it("takes only an active Automotives Voucher of the buyer's", async () => {
    const car = await makeListing(pg.db);
    const buyer = await makeCustomer(pg.db);
    const other = await makeCustomer(pg.db);
    const vouchers = [
      await giveVoucher(buyer.id, { covers: { valueSen: 2000 } }),
      await carVoucher(other.id),
      await giveVoucher(buyer.id, { companyId: ids.automotives, covers: { valueSen: 100_000 }, status: "cancelled" }),
      await giveVoucher(buyer.id, {
        companyId: ids.automotives,
        covers: { valueSen: 100_000 },
        expiresAt: new Date(myt("2026-12-01 12:00")),
      }),
    ];
    for (const v of vouchers) {
      await refusedBoth(
        { listingId: car.id, buyerCustomerId: buyer.id, points: 0, voucherId: v.id },
        "voucher-not-usable",
      );
    }
  });

  it("sells only an Available or Reserved car", async () => {
    const buyer = await makeCustomer(pg.db);
    for (const status of ["sold", "draft"] as const) {
      const car = await makeListing(pg.db, { status });
      await refusedBoth({ listingId: car.id, buyerCustomerId: buyer.id, points: 0 }, "listing-not-available");
    }
    const reserved = await makeListing(pg.db, { status: "reserved" });
    expect((await sell({ listingId: reserved.id, buyerCustomerId: buyer.id, points: 0 })).status).toBe(201);
    const again = await sell({ listingId: reserved.id, buyerCustomerId: (await makeCustomer(pg.db)).id, points: 0 });
    expect(again.status).toBe(422);
    expect(await problemType(again)).toBe("/problems/listing-not-available");
  });

  it("sells a car once when two sales race for it, and spends the buyer's Points once", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 3460, expires: "2028-06-01" }]);
    // RM168,800 less RM100 of Points
    const payments = [{ method: "card", amountSen: 16_870_000, reference: "CARD-0002" }];
    const choice = { listingId: car.id, buyerCustomerId: m.customerId, points: 2000, payments };
    const raced = await Promise.all([sell(choice), sell(choice, staff.owner)]);
    expect(raced.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await problemType(raced.find((r) => r.status === 422)!)).toBe("/problems/listing-not-available");

    const points = await pointsOf(m);
    expect(points).toMatchObject({ balance: 1460, spendable: 1460, pendingTotal: 1687 });
    expect(points.movements.map((x) => [x.type, x.points])).toEqual([
      ["earn", 1687],
      ["spend", -2000],
    ]);
    expect(await json(await lookUp(m.phone))).toMatchObject({ customer: { carsBought: [{ listingId: car.id }] } });
  });

  it("needs bank transfer, financing or card payments that add up exactly to the net amount", async () => {
    const car = await makeListing(pg.db);
    const buyer = await makeCustomer(pg.db);
    const off = [
      [{ method: "bank_transfer", amountSen: 16_879_999, reference: "TT-1" }],
      [{ method: "financing", amountSen: 16_880_001, reference: "LN-1" }],
      [
        { method: "card", amountSen: 1_000_000, reference: "CARD-1" },
        { method: "financing", amountSen: 15_000_000, reference: "LN-2" },
      ],
    ];
    for (const payments of off) {
      const res = await sell({ listingId: car.id, buyerCustomerId: buyer.id, points: 0, payments });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/payments-mismatch");
    }
    expect((await listings(staff.sales, "?status=available")).map((l) => l.id)).toContain(car.id);
    expect(await json(await lookUp(buyer.phone))).toMatchObject({ customer: { carsBought: [] } });
  });

  it("previews without changing anything", async () => {
    const car = await makeListing(pg.db);
    const m = await makeClubCustomer();
    await giveLots(m.customerId, [{ points: 3460, expires: "2028-06-01" }]);
    const rm1000 = await carVoucher(m.customerId);
    const choice = { listingId: car.id, buyerCustomerId: m.customerId, points: 3000, voucherId: rm1000.id };
    expect((await preview(choice)).status).toBe(200);
    expect((await preview(choice)).status).toBe(200);
    expect(await pointsOf(m)).toMatchObject({ balance: 3460, spendable: 3460, pendingTotal: 0, movements: [] });
    expect(await json(await lookUp(m.phone))).toMatchObject({ customer: { vouchers: [{ id: rm1000.id }] } });
    expect((await listings(staff.sales, "?status=available")).map((l) => l.id)).toContain(car.id);
    expect(await inbox(m.customerId)).toEqual([]);
  });

  it("rejects money and methods the contract doesn't allow", async () => {
    const car = await makeListing(pg.db);
    const buyer = await makeCustomer(pg.db);
    const choice = { listingId: car.id, buyerCustomerId: buyer.id, points: 0 };
    const bad: Record<string, unknown>[] = [
      { ...choice, payments: [{ method: "duitnow_qr", amountSen: 16_880_000, reference: "X" }] },
      { ...choice, payments: [{ method: "card", amountSen: 16_880_000 }] },
      { ...choice, payments: [] },
      { ...choice, netSen: 100, payments: C200_PAID },
      { ...choice, points: -20, payments: C200_PAID },
      { ...choice, listingId: "C200", payments: C200_PAID },
    ];
    for (const body of bad) {
      const res = await t.post("admin", "/api/admin/showroom/sales", { cookie: staff.sales.cookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    const priced = await preview({ ...choice, priceSen: 1 } as never);
    expect(priced.status).toBe(400);
    const unknown = await preview({ listingId: car.id, buyerCustomerId: car.id, points: 0 });
    expect(unknown.status).toBe(404);
  });
});

describe("who is refused", () => {
  type Site = "root" | "club" | "admin";
  type Call = { name: string; method: "get" | "post" | "patch"; path: string; body?: unknown };

  // a Sales login that is also a Customer, buying for themselves
  async function salesWithOwnCustomer() {
    const own = await makeCustomer(pg.db);
    const row = await makeStaff(pg.db, "sales", null, { customerId: own.id, phone: own.phone });
    return { customer: own, cookie: await signInStaff(t, row.email!) };
  }

  async function showroomCalls(): Promise<Call[]> {
    const car = await makeListing(pg.db);
    const other = await makeListing(pg.db);
    const buyer = await makeCustomer(pg.db);
    await enquire({ listingId: car.id, name: "Nurul", phone: fakePhone(), wantsTestDrive: false });
    const [open] = (await enquiries(staff.sales)).filter((e) => e.listing.id === car.id);
    const choice = { listingId: car.id, buyerCustomerId: buyer.id, points: 0 };
    return [
      { name: "listings", method: "get", path: "/api/admin/showroom/listings" },
      { name: "new listing", method: "post", path: "/api/admin/showroom/listings", body: newCar() },
      {
        name: "edit listing",
        method: "patch",
        path: `/api/admin/showroom/listings/${other.id}`,
        body: { priceSen: 16_500_000 },
      },
      {
        name: "listing photo",
        method: "post",
        path: "/api/admin/uploads",
        body: { purpose: "listing", ownerId: other.id, contentType: "image/jpeg", bytes: 1000 },
      },
      {
        name: "listing status",
        method: "post",
        path: `/api/admin/showroom/listings/${car.id}/status`,
        body: { status: "reserved" },
      },
      { name: "enquiries", method: "get", path: "/api/admin/showroom/enquiries" },
      { name: "close enquiry", method: "post", path: `/api/admin/showroom/enquiries/${open!.id}/close` },
      { name: "buyer lookup", method: "post", path: "/api/admin/showroom/buyer-lookup", body: { phone: buyer.phone } },
      { name: "preview", method: "post", path: "/api/admin/showroom/sales/preview", body: choice },
      { name: "sale", method: "post", path: "/api/admin/showroom/sales", body: { ...choice, payments: C200_PAID } },
      { name: "my sales", method: "get", path: "/api/admin/showroom/my-sales" },
    ];
  }

  const call = (site: Site, c: Call, cookie?: string) =>
    t[c.method](site, c.path, { cookie, ...(c.body === undefined ? {} : { body: c.body }) });

  it("refuses Front Desk, Detailers and Branch Managers on every showroom endpoint, and changes nothing", async () => {
    const calls = await showroomCalls();
    const before = (await listings(staff.sales)).length;
    for (const [who, actor] of [
      ["Front Desk", staff.desk],
      ["a Detailer", staff.detailer],
      ["a Branch Manager", staff.manager],
      ["another Branch's Manager", staff.otherManager],
    ] as const) {
      for (const c of calls) {
        const res = await call("admin", c, actor.cookie);
        expect(res.status, `${who} ${c.name}`).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
    const named = (name: string) => calls.find((c) => c.name === name)!.path;
    const shown = await listings(staff.sales);
    expect(shown.find((l) => named("listing status").includes(l.id))).toMatchObject({ status: "available" });
    expect(shown.find((l) => named("edit listing").includes(l.id))).toMatchObject({ priceSen: 16_880_000 });
    expect(shown).toHaveLength(before);
    expect((await enquiries(staff.sales, "?status=closed")).map((e) => e.id)).not.toContain(
      named("close enquiry").split("/")[5],
    );
  });

  it("lets the Owner do what Sales does", async () => {
    for (const c of await showroomCalls()) {
      const res = await call("admin", c, staff.owner.cookie);
      expect(res.status, c.name).toBeLessThan(300);
    }
  });

  it("refuses no session, a Customer's session and the other sites", async () => {
    const m = await makeClubCustomer();
    for (const c of await showroomCalls()) {
      expect((await call("admin", c)).status, `no session ${c.name}`).toBe(401);
      expect((await call("admin", c, m.cookie)).status, `club cookie ${c.name}`).toBe(401);
      for (const site of ["club", "root"] as Site[]) {
        expect((await call(site, c, staff.sales.cookie)).status, `${site} ${c.name}`).toBe(403);
      }
    }
    const make = { phone: fakePhone(), name: "Nurul Huda", messageLanguage: "ms" };
    expect((await createCustomer(make, {})).status).toBe(401);
    expect((await createCustomer(make, m)).status).toBe(401);
    for (const site of ["club", "root"] as Site[]) {
      const res = await t.post(site, "/api/admin/customers", { cookie: staff.sales.cookie, body: make });
      expect(res.status, site).toBe(403);
    }
    expect(await json(await lookUp(make.phone))).toEqual({ status: "not_found" });
  });

  it("never sells to, previews for or looks up the actor's own Customer", async () => {
    const me = await salesWithOwnCustomer();
    const car = await makeListing(pg.db);
    const choice = { listingId: car.id, buyerCustomerId: me.customer.id, points: 0 };
    for (const res of [await lookUp(me.customer.phone, me), await preview(choice, me), await sell(choice, me)]) {
      expect(res.status).toBe(403);
    }
    expect(await auditFor(me.customer.id, "customer.view")).toEqual([]);
    expect((await listings(staff.sales, "?status=available")).map((l) => l.id)).toContain(car.id);
    // someone else can still sell to them
    expect((await sell(choice)).status).toBe(201);
  });

  it("lets Front Desk and Managers create Customers, but not Detailers", async () => {
    const body = () => ({ phone: fakePhone(), name: "Nurul Huda", messageLanguage: "ms" });
    expect((await createCustomer(body(), staff.detailer)).status).toBe(403);
    for (const who of [staff.desk, staff.manager, staff.owner]) {
      expect((await createCustomer(body(), who)).status).toBe(201);
    }
    for (const bad of [
      { ...body(), phone: "0123456789" },
      { ...body(), messageLanguage: "fr" },
      { ...body(), name: "" },
      { ...body(), tier: "black" },
    ]) {
      expect((await createCustomer(bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("rejects bad input on the showroom reads and lookups", async () => {
    const bad = [
      t.get("admin", "/api/admin/showroom/listings?status=gone", { cookie: staff.sales.cookie }),
      t.get("admin", "/api/admin/showroom/enquiries?status=new", { cookie: staff.sales.cookie }),
      t.get("admin", "/api/admin/showroom/listings?buyer=x", { cookie: staff.sales.cookie }),
      lookUp("011-0000 1001"),
      t.post("admin", `/api/admin/showroom/listings/not-a-uuid/status`, {
        cookie: staff.sales.cookie,
        body: { status: "reserved" },
      }),
    ];
    for (const res of await Promise.all(bad)) expect(res.status).toBe(400);
  });
});
