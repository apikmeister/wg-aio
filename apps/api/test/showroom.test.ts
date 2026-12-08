import { afterAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { createCacheRefresher } from "../src/cache.js";
import { json } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { config } from "./support.js";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
const t = gatedApp(pg, () => ({ cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }) }));
const { staff } = billingWorld(pg, t);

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
