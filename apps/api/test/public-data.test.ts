import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCacheRefresher } from "../src/cache.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { freshIp, json, latestCode, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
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
  storage: bucket.storage,
  cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }),
}));

const access = {} as Record<Site, string>;

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    realNow: () => t.now(),
  });
  for (const site of ["root", "club", "admin"] as const) access[site] = await enter(t, site);
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: access.root });
  expect(res.status).toBe(200);
}, 120_000);

const read = async <T>(path: string, site: Site = "root") => {
  const res = await t.get(site, path, { cookie: access[site] });
  expect(res.status, path).toBe(200);
  return json<T>(res);
};

type PublicBranch = {
  code: string;
  name: { en: string };
  address: { en: string };
  phone: string;
  appointmentRecommended: boolean;
  doesFilm: boolean;
  hours: { weekday: number; opensAt: string | null; closesAt: string | null }[];
  closedDates: { date: string; reason: { en: string } }[];
};

describe("GET /api/public/branches", () => {
  it("lists every Branch with its address, hours and the closed dates still to come", async () => {
    const { branches } = await read<{ branches: PublicBranch[] }>("/api/public/branches");
    expect(branches.map((b) => b.name.en)).toEqual(["Cheras", "Kota Damansara", "Old Klang Road"]);

    const kd = branches.find((b) => b.code === "kd")!;
    expect(kd).toMatchObject({
      address: { en: "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya" },
      phone: "+601100000101",
      appointmentRecommended: true,
      doesFilm: true,
    });
    // closed on Sundays
    expect(kd.hours).toEqual([
      { weekday: 0, opensAt: null, closesAt: null },
      ...[1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensAt: "09:30", closesAt: "18:00" })),
    ]);
    // the Sultan of Selangor's Birthday on 11 Dec is already past on the 12th
    expect(kd.closedDates.slice(0, 2)).toEqual([
      { date: "2026-12-25", reason: expect.objectContaining({ en: "Christmas Day" }) },
      { date: "2027-01-01", reason: expect.objectContaining({ en: "New Year's Day" }) },
    ]);

    const okr = branches.find((b) => b.code === "okr")!;
    expect(okr).toMatchObject({ appointmentRecommended: false, doesFilm: false });
    expect(okr.hours[0]).toEqual({ weekday: 0, opensAt: "10:00", closesAt: "21:00" });
    // the Federal Territory Day closes the KL Branches only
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
  photo: { id: string; url: string } | null;
};

// a seeded Staff persona, signed in with the demo password
async function persona(key: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: `${key}@example.test`, password: DEMO.personaPassword },
    cookie: access.admin,
    ip: freshIp(),
  });
  expect(res.status, key).toBe(200);
  return both(access.admin, sessionCookie(res));
}

describe("GET /api/public/listings", () => {
  it("shows the cars for sale, Available first, with what the drawer needs and no draft", async () => {
    const sales = await persona("marcus");
    const made = await t.post("admin", "/api/admin/showroom/listings", {
      cookie: sales,
      body: {
        vehicle: { make: "Honda", model: "City 1.5 V", year: 2023, colour: "Ignite Red", sizeClass: "S" },
        priceSen: 8_880_000,
        description: { en: "2023 Honda City 1.5 V, one owner." },
        body: "Sedan",
        transmission: "CVT",
        mileageKm: 12_000,
      },
    });
    expect(made.status).toBe(201);
    const draft = await json<{ id: string }>(made);

    const { listings } = await read<{ listings: PublicListing[] }>("/api/public/listings");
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
      priceSen: 22_800_000,
      mileageKm: 52_000,
      body: "SUV",
      colour: "Polar White",
      transmission: "Automatic",
      photo: null,
    });

    expect((await t.get("root", `/api/public/listings/${draft.id}`, { cookie: access.root })).status).toBe(404);
    const glc = listings.find((l) => l.title === "2020 Mercedes-Benz GLC 300 4MATIC")!;
    expect(await read(`/api/public/listings/${glc.id}`)).toEqual(glc);
  });
});

describe("public data", () => {
  async function member(phone: string) {
    const ip = freshIp();
    await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: access.club, ip });
    const code = await latestCode(pg.db, phone);
    const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code }, cookie: access.club, ip });
    expect(res.status).toBe(200);
    return both(access.club, sessionCookie(res));
  }

  const paths = async () => {
    const { listings } = await read<{ listings: PublicListing[] }>("/api/public/listings");
    return [
      "/api/public/catalogue",
      "/api/public/branches",
      "/api/public/listings",
      `/api/public/listings/${listings[0]!.id}`,
      "/api/public/booking-terms",
    ];
  };

  it("is the same with or without a session, on every site, and never sets a cookie", async () => {
    const signedIn: [Site, string][] = [
      ["club", await member("+601100001001")],
      ["admin", await persona("owner")],
    ];
    for (const path of await paths()) {
      const plain = await t.get("root", path, { cookie: access.root });
      expect(plain.status, path).toBe(200);
      expect(plain.headers.get("set-cookie"), path).toBeNull();
      const body = await plain.text();
      for (const [site, cookie] of signedIn) {
        const res = await t.get(site, path, { cookie });
        expect(res.headers.get("set-cookie"), `${site} ${path}`).toBeNull();
        expect(await res.text(), `${site} ${path}`).toBe(body);
      }
    }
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
