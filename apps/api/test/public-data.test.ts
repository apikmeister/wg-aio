import { v7 as uuid } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { staffId } from "../src/demo/seed/people.js";
import { freshIp, json, latestCode, MINUTE, sessionCookie } from "./auth-support.js";
import { problemType } from "./billing.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter, personaSession } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

type Site = "root" | "club" | "admin";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());

let resetService: DemoReset;
const bucket = memoryStorage();
const t = demoApp(pg, {}, () => ({
  demoReset: (ctx) => resetService(ctx),
  storage: { ...bucket.storage, presignGet: async (key) => `https://bucket.test/${key}?expires=300` },
  cache: web.refresher(config.cacheRefreshKey),
}));

const access = {} as Record<Site, string>;

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  for (const site of ["root", "club", "admin"] as const) access[site] = await enter(t, site);
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: access.root });
  expect(res.status).toBe(200);
}, 120_000);

const read = async <T>(path: string, site: Site = "root", cookie = access[site]) => {
  const res = await t.get(site, path, { cookie });
  expect(res.status, path).toBe(200);
  return json<T>(res);
};

const persona = async (key: string) => both(access.admin, await personaSession(t, key, access.admin));

async function memberSession(phone: string) {
  const ip = freshIp();
  await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: access.club, ip });
  const code = await latestCode(pg.db, phone);
  const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code }, cookie: access.club, ip });
  expect(res.status).toBe(200);
  return sessionCookie(res)!;
}

type PublicBranch = {
  id: string;
  code: string;
  name: { en: string };
  address: { en: string };
  phone: string;
  appointmentRecommended: boolean;
  doesFilm: boolean;
  hours: { weekday: number; opensAt: string | null; closesAt: string | null }[];
  closedDates: { date: string; reason: { en: string } }[];
};

const branches = async () => (await read<{ branches: PublicBranch[] }>("/api/public/branches")).branches;

describe("GET /api/public/branches", () => {
  it("lists every Branch with its address, hours and the closed dates still to come", async () => {
    const all = await branches();
    expect(all.map((b) => b.name.en)).toEqual(["Cheras", "Kota Damansara", "Old Klang Road"]);

    const kd = all.find((b) => b.code === "kd")!;
    expect(kd).toMatchObject({
      address: { en: "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya" },
      phone: "+601100000101",
      appointmentRecommended: true,
      doesFilm: true,
    });
    expect(kd.hours).toEqual([
      { weekday: 0, opensAt: null, closesAt: null },
      ...[1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensAt: "09:30", closesAt: "18:00" })),
    ]);
    // the Sultan of Selangor's Birthday on 11 Dec is already past on the 12th
    expect(kd.closedDates.slice(0, 2)).toEqual([
      { date: "2026-12-25", reason: expect.objectContaining({ en: "Christmas Day" }) },
      { date: "2027-01-01", reason: expect.objectContaining({ en: "New Year's Day" }) },
    ]);

    const okr = all.find((b) => b.code === "okr")!;
    expect(okr).toMatchObject({ appointmentRecommended: false, doesFilm: false });
    expect(okr.hours[0]).toEqual({ weekday: 0, opensAt: "10:00", closesAt: "21:00" });
    // Federal Territory Day closes the KL Branches only
    expect(okr.closedDates.map((d) => d.date)).toContain("2027-02-01");
    expect(kd.closedDates.map((d) => d.date)).not.toContain("2027-02-01");
  });
});

type PublicListing = {
  id: string;
  status: string;
  title: string;
  priceSen: number;
  mileageKm: number;
  body: string;
  colour: string | null;
  transmission: string;
  photos: { id: string; url: string }[];
  showroom: { name: string; phone: string; address: { en: string }; mapUrl: string | null } | null;
};

const publicListings = async () => (await read<{ listings: PublicListing[] }>("/api/public/listings")).listings;

// the Kota Damansara Branch's address, which the showroom shares
const KD_ADDRESS = "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya";
const SHOWROOM = {
  name: "Wheelersgate Automotives",
  phone: "+601100000404",
  address: { en: KD_ADDRESS, ms: KD_ADDRESS, "zh-CN": KD_ADDRESS },
  mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(KD_ADDRESS)}`,
};

describe("the showroom on a public Listing", () => {
  it("gives every car the sales number and the showroom's address and map from the Wheelersgate record", async () => {
    const listings = await publicListings();
    expect(listings.length).toBeGreaterThan(0);
    expect(listings.every((l) => JSON.stringify(l.showroom) === JSON.stringify(SHOWROOM))).toBe(true);
    expect((await read<PublicListing>(`/api/public/listings/${listings[0]!.id}`)).showroom).toEqual(SHOWROOM);

    await pg.owner.query("UPDATE company SET phone = '+601100000405', map_url = NULL WHERE code = 'wg_automotives'");
    try {
      expect((await publicListings())[0]!.showroom).toEqual({ ...SHOWROOM, phone: "+601100000405", mapUrl: null });
      // half a contact is no contact
      await pg.owner.query("UPDATE company SET phone = NULL WHERE code = 'wg_automotives'");
      expect((await publicListings())[0]!.showroom).toBeNull();
    } finally {
      await pg.owner.query("UPDATE company SET phone = $1, map_url = $2 WHERE code = 'wg_automotives'", [
        SHOWROOM.phone,
        SHOWROOM.mapUrl,
      ]);
    }
  });
});

describe("GET /api/public/listings", () => {
  it("shows the cars for sale, Available first, with what the drawer needs and no draft", async () => {
    const sales = await persona("marcus");
    const made = await t.post("admin", "/api/admin/showroom/listings", {
      cookie: sales,
      body: {
        vehicle: { make: "Honda", model: "City 1.5 V", year: 2023, colour: "Ignite Red", sizeClass: "S" },
        priceSen: 8_880_000,
        description: { en: "2023 Honda City 1.5 V, one owner." },
        body: "sedan",
        transmission: "automatic",
        mileageKm: 12_000,
      },
    });
    expect(made.status).toBe(201);
    const draft = await json<{ id: string }>(made);

    const listings = await publicListings();
    expect(listings.map((l) => l.id)).not.toContain(draft.id);
    expect(listings.map((l) => l.status)).toEqual([
      ...listings.filter((l) => l.status === "available").map(() => "available"),
      ...listings.filter((l) => l.status === "reserved").map(() => "reserved"),
      ...listings.filter((l) => l.status === "sold").map(() => "sold"),
    ]);
    expect(listings.find((l) => l.title === "2020 Mercedes-Benz GLC 300 4MATIC")).toEqual({
      id: expect.any(String),
      status: "reserved",
      title: "2020 Mercedes-Benz GLC 300 4MATIC",
      make: "Mercedes-Benz",
      model: "GLC 300 4MATIC",
      year: 2020,
      priceSen: 22_800_000,
      mileageKm: 52_000,
      body: "suv",
      colour: "Polar White",
      transmission: "automatic",
      description: expect.objectContaining({ en: expect.stringContaining("GLC 300") }),
      specs: expect.objectContaining({ condition: "used", engineCc: 1991, drive: "awd", owners: 2 }),
      photos: [],
      finance: { rateBp: 300, downPct: 10, years: 9 },
      listedAt: "2026-11-08T02:00:00.000Z",
      wasPriceSen: null,
      priceCutAt: null,
      showroom: SHOWROOM,
    });

    expect((await t.get("root", `/api/public/listings/${draft.id}`, { cookie: access.root })).status).toBe(404);
    const glc = listings.find((l) => l.title === "2020 Mercedes-Benz GLC 300 4MATIC")!;
    expect(await read(`/api/public/listings/${glc.id}`)).toEqual(glc);
  });

  it("never shows a car taken off the site, whatever its status says", async () => {
    const [car] = await pg.db
      .insert(s.vehicle)
      .values({
        make: "Perodua",
        model: "Myvi 1.5 AV",
        year: 2022,
        colour: "Granite Grey",
        sizeClass: "S",
        isStock: true,
      })
      .returning();
    const [hidden] = await pg.db
      .insert(s.listing)
      .values({
        vehicleId: car!.id,
        priceSen: 5_280_000,
        description: { en: "2022 Perodua Myvi 1.5 AV." },
        body: "hatchback",
        transmission: "automatic",
        mileageKm: 30_000,
        status: "available",
        published: false,
      })
      .returning();
    expect((await publicListings()).map((l) => l.id)).not.toContain(hidden!.id);
    expect((await t.get("root", `/api/public/listings/${hidden!.id}`, { cookie: access.root })).status).toBe(404);
  });

  it("refuses an id that isn't one", async () => {
    for (const path of ["/api/public/listings/not-an-id", `/api/public/listings/not-an-id/photos/${uuid()}`]) {
      const res = await t.get("root", path, { cookie: access.root });
      expect(res.status, path).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    const [first] = await publicListings();
    const res = await t.get("root", `/api/public/listings/${first!.id}/photos/nope`, { cookie: access.root });
    expect(res.status).toBe(400);
  });
});

describe("public data", () => {
  let photoPath = "";

  beforeAll(async () => {
    const [first] = await publicListings();
    const id = uuid();
    await pg.db.insert(s.photo).values({
      id,
      purpose: "listing",
      ownerId: first!.id,
      objectKey: `clean/${id}.webp`,
      width: 1600,
      height: 1067,
      uploadedByLoginId: staffId("marcus"),
    });
    photoPath = (await read<PublicListing>(`/api/public/listings/${first!.id}`)).photos[0]!.url;
  });

  const paths = async () => [
    "/api/public/catalogue",
    "/api/public/branches",
    "/api/public/listings",
    `/api/public/listings/${(await publicListings())[0]!.id}`,
    photoPath,
    "/api/public/booking-terms",
  ];

  it("is the same with or without a session, on every site, and never sets a cookie", async () => {
    const signedIn: [Site, string][] = [
      ["club", both(access.club, await memberSession("+601100001001"))],
      ["admin", await persona("owner")],
    ];
    for (const path of await paths()) {
      const plain = await t.get("root", path, { cookie: access.root });
      expect(plain.status, path).toBeLessThan(400);
      expect(plain.headers.get("set-cookie"), path).toBeNull();
      const location = plain.headers.get("location");
      const body = await plain.text();
      for (const [site, cookie] of signedIn) {
        const res = await t.get(site, path, { cookie });
        expect(res.headers.get("set-cookie"), `${site} ${path}`).toBeNull();
        expect(res.headers.get("location"), `${site} ${path}`).toBe(location);
        expect(await res.text(), `${site} ${path}`).toBe(body);
      }
    }
    expect((await t.get("root", photoPath, { cookie: access.root })).headers.get("location")).toMatch(
      /^https:\/\/bucket\.test\/clean\//,
    );
  });

  it("refuses a made-up site, a missing key and, in Demo Mode, no access cookie", async () => {
    for (const path of await paths()) {
      const evil = await t.get("root", path, { cookie: access.root, headers: { "x-wg-site": "evil" } });
      expect(evil.status, path).toBe(403);
      const keyless = await t.get("root", path, { cookie: access.root, headers: { "x-wg-key": "" } });
      expect(keyless.status, path).toBe(401);
      expect((await t.get("root", path)).status, path).toBe(403);
    }
  });
});

describe("GET /api/public/booking-terms", () => {
  it("shows the version in force on the Demo Clock, in every language", async () => {
    const terms = await read<{ version: number; body: Record<string, string>; publishedAt: string }>(
      "/api/public/booking-terms",
    );
    expect(terms).toMatchObject({ version: 2, publishedAt: "2026-12-01T01:00:00.000Z" });
    expect(Object.keys(terms.body).sort()).toEqual(["en", "ms", "zh-CN"]);
    expect(terms.body.en).toContain("An unpaid Deposit releases the slot after 15 minutes.");
    expect(terms.body.ms).toContain("Slot dilepaskan jika deposit tidak dibayar dalam 15 minit.");
  });
});

type CatalogueService = {
  id: string;
  code: string;
  pricing: string;
  fromSen?: number | null;
  rates: { sizeClass: string; priceSen: number; durationMin: number }[];
};

const PRICES_TAGS = ["prices:en", "prices:ms", "prices:zh-CN"];

const catalogue = async () => (await read<{ services: CatalogueService[] }>("/api/public/catalogue")).services;
const priceOf = async (code: string, size: string) =>
  (await catalogue()).find((s) => s.code === code)!.rates.find((r) => r.sizeClass === size)!.priceSen;

describe("GET /api/public/catalogue", () => {
  it("gives PPF its published from price, and window film and the Size Class Services none", async () => {
    const services = await catalogue();
    const fromOf = (code: string) => services.find((s) => s.code === code)!.fromSen;
    expect(fromOf("partial_ppf")).toBe(159_900);
    expect(fromOf("full_ppf")).toBe(299_900);
    expect(fromOf("headlight_mirror_ppf")).toBe(39_900);
    expect(fromOf("window_film")).toBeNull();
    for (const s of services.filter((s) => s.pricing === "size_class")) expect(s.fromSen, s.code).toBeNull();
  });
});

// as the Owner's screen sends it, with some prices changed: { "fine_polish:M": 55_000 }
async function priceTable(change: Record<string, number> = {}) {
  const services = (await catalogue()).filter((s) => s.pricing === "size_class");
  return {
    rates: services.flatMap((s) =>
      s.rates.map((r) => ({
        serviceId: s.id,
        sizeClass: r.sizeClass,
        priceSen: change[`${s.code}:${r.sizeClass}`] ?? r.priceSen,
      })),
    ),
  };
}

const reauth = async (cookie: string) => {
  const res = await t.post("admin", "/api/admin/auth/reauth", {
    cookie,
    body: { password: DEMO.personaPassword },
    ip: freshIp(),
  });
  expect(res.status).toBe(204);
};

const putPrices = (cookie: string, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/prices", { cookie, body });

type AuditEntry = { before: unknown; after: unknown };
const pricesAudit = async (owner: string) =>
  (await read<{ entries: AuditEntry[] }>("/api/admin/audit?action=settings.prices", "admin", owner)).entries;

type BookingLine = { serviceId: string | null; priceSen: number };
type BookingDetail = { id: string; vehicle: { sizeClass: string }; lines: BookingLine[] };

async function bookedLine(owner: string) {
  const cheras = (await branches()).find((b) => b.code === "chr")!;
  const board = await read<{
    bays: { items: ({ kind: "booking"; id: string } | { kind: "job"; booking: { id: string } | null })[] }[];
  }>(`/api/admin/board?branchId=${cheras.id}&date=2026-12-12`, "admin", owner);
  const ids = board.bays.flatMap((b) => b.items.map((i) => (i.kind === "booking" ? i.id : i.booking?.id)));
  const priced = new Map(
    (await catalogue()).filter((s) => s.pricing === "size_class").map((s) => [s.id, s.code] as const),
  );
  for (const id of ids.filter(Boolean)) {
    const booking = await read<BookingDetail>(`/api/admin/bookings/${id}`, "admin", owner);
    const line = booking.lines.find((l) => l.serviceId && priced.has(l.serviceId));
    if (line) return { booking, line, code: priced.get(line.serviceId!)!, sizeClass: booking.vehicle.sizeClass };
  }
  throw new Error("no priced Booking on the Cheras board");
}

describe("PUT /api/admin/settings/prices", () => {
  it("lets the Owner change a price, shows it on the public site and refreshes the prices once it's saved", async () => {
    const owner = await persona("owner");
    await reauth(owner);
    const since = (await web.settled()).length;
    const body = await priceTable({ "fine_polish:M": 55_000 });
    const res = await web.lookDuring(
      () => priceOf("fine_polish", "M"),
      () => putPrices(owner, body),
    );
    expect(res.status).toBe(200);
    expect(await priceOf("fine_polish", "M")).toBe(55_000);
    expect(await priceOf("fine_polish", "L")).toBe(62_000);
    expect((await web.settled()).slice(since).map((c) => [c.body, c.seen])).toEqual([[{ tags: PRICES_TAGS }, 55_000]]);
  });

  it("audits what changed, before and after, and leaves Bookings already made at their price", async () => {
    const owner = await persona("owner");
    const { booking, line, code, sizeClass } = await bookedLine(owner);
    const was = await priceOf(code, sizeClass);

    await reauth(owner);
    const res = await putPrices(owner, await priceTable({ [`${code}:${sizeClass}`]: was + 200 }));
    expect(res.status).toBe(200);

    expect((await pricesAudit(owner))[0]).toMatchObject({
      before: { rates: [{ service: code, sizeClass, priceSen: was }] },
      after: { rates: [{ service: code, sizeClass, priceSen: was + 200 }] },
    });
    expect(await priceOf(code, sizeClass)).toBe(was + 200);
    const after = await read<BookingDetail>(`/api/admin/bookings/${booking.id}`, "admin", owner);
    expect(after.lines.find((l) => l.serviceId === line.serviceId)).toMatchObject({ priceSen: line.priceSen });
  });

  it("writes no audit entry and refreshes nothing when no price changes", async () => {
    const owner = await persona("owner");
    await reauth(owner);
    const audited = (await pricesAudit(owner)).length;
    const since = (await web.settled()).length;
    const res = await putPrices(owner, await priceTable());
    expect(res.status).toBe(200);
    expect(await pricesAudit(owner)).toHaveLength(audited);
    expect((await web.settled()).slice(since)).toEqual([]);
  });

  it("keeps the new price when the public site can't be refreshed", async () => {
    const owner = await persona("owner");
    await reauth(owner);
    const body = await priceTable({ "hydro_sealant:L": 4_800 });
    const { result } = await web.failing(() => putPrices(owner, body));
    expect(result.status).toBe(200);
    expect(await priceOf("hydro_sealant", "L")).toBe(4_800);
  });

  it("answers without waiting for the public site to take the refresh", async () => {
    const owner = await persona("owner");
    await reauth(owner);
    const body = await priceTable({ "hydro_sealant:L": 5_000 });
    const since = (await web.settled()).length;
    await web.stalled(async () => {
      expect((await putPrices(owner, body)).status).toBe(200);
      expect(await priceOf("hydro_sealant", "L")).toBe(5_000);
    });
    expect((await web.settled()).slice(since).map((c) => c.body)).toEqual([{ tags: PRICES_TAGS }]);
  });

  async function unchanged(attempt: () => Promise<void>) {
    const price = await priceOf("basic_polish", "S");
    const since = (await web.settled()).length;
    await attempt();
    expect(await priceOf("basic_polish", "S")).toBe(price);
    expect((await web.settled()).slice(since)).toEqual([]);
  }

  it("needs the password re-entered in the last 5 minutes", async () => {
    const owner = await persona("owner");
    const body = await priceTable({ "basic_polish:S": 1 });
    await unchanged(async () => {
      const res = await putPrices(owner, body);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/reauth-required");
    });
    await reauth(owner);
    t.advance(6 * MINUTE);
    await unchanged(async () => expect((await putPrices(owner, body)).status).toBe(403));
  });

  it("refuses every other role, the other sites, no session and a Member's session", async () => {
    const body = await priceTable({ "basic_polish:S": 1 });
    await unchanged(async () => {
      for (const key of ["siewling", "nadia", "amir", "marcus"]) {
        const cookie = await persona(key);
        await reauth(cookie);
        const res = await putPrices(cookie, body);
        expect(res.status, key).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
      const owner = await persona("owner");
      await reauth(owner);
      for (const site of ["root", "club"] as const) {
        expect((await putPrices(both(access[site], owner), body, site)).status, site).toBe(403);
      }
      expect((await putPrices(access.admin, body)).status).toBe(401);
      const member = await memberSession("+601100001005");
      expect((await putPrices(both(access.admin, member), body)).status).toBe(401);
    });
  });

  it("rejects prices outside the contract, and a Service not priced by Size Class", async () => {
    const owner = await persona("owner");
    await reauth(owner);
    const services = await catalogue();
    const polish = { serviceId: services.find((s) => s.code === "basic_polish")!.id, sizeClass: "S", priceSen: 1 };
    const ppf = services.find((s) => s.code === "partial_ppf")!;
    await unchanged(async () => {
      const bad: unknown[] = [
        { rates: [] },
        { rates: [{ ...polish, priceSen: -100 }] },
        { rates: [{ ...polish, priceSen: 2_500.5 }] },
        { rates: [{ ...polish, priceSen: "2500" }] },
        { rates: [{ ...polish, priceSen: 10_000_001 }] },
        { rates: [{ ...polish, sizeClass: "XXL" }] },
        { rates: [{ ...polish, durationMin: 30 }] },
        { rates: [polish, { ...polish, priceSen: 2 }] },
        { rates: [polish], note: "x" },
        { rates: polish },
      ];
      for (const body of bad) {
        const res = await putPrices(owner, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(await problemType(res)).toBe("/problems/validation");
      }
      for (const serviceId of [ppf.id, crypto.randomUUID()]) {
        const res = await putPrices(owner, { rates: [polish, { serviceId, sizeClass: "M", priceSen: 1 }] });
        expect(res.status).toBe(422);
        expect(await problemType(res)).toBe("/problems/unknown-rate");
      }
    });
  });
});
