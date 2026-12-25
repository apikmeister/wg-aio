import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, json } from "./auth-support.js";
import { useDb } from "./db.js";

// a database made before the showroom had a contact, and never reseeded
const pg = useDb({
  migration: "0017_showroom_contact_and_request_service",
  run: async (owner) => {
    await owner.query(`INSERT INTO company (id, code, legal_name, display_name) VALUES
      (gen_random_uuid(), 'wg_detailing', 'WG Detailing Sdn Bhd', 'WG Detailing'),
      (gen_random_uuid(), 'wg_automotives', 'Wheelersgate Automotives (M) Sdn Bhd', 'Wheelersgate Automotives')`);
  },
});
const t = authApp(pg);

const KD_ADDRESS = "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya";

beforeAll(async () => {
  const [car] = await pg.db
    .insert(s.vehicle)
    .values({ make: "Honda", model: "City 1.5 V", year: 2023, sizeClass: "S", isStock: true })
    .returning();
  await pg.db.insert(s.listing).values({
    vehicleId: car!.id,
    priceSen: 8_880_000,
    description: { en: "2023 Honda City 1.5 V." },
    body: "sedan",
    transmission: "automatic",
    mileageKm: 12_000,
    status: "available",
    published: true,
  });
});

describe("the showroom contact on a database that was only migrated", () => {
  it("is filled in by the migration, so public Listings carry it", async () => {
    const res = await t.get("root", "/api/public/listings");
    expect(res.status).toBe(200);
    const [car] = (await json<{ listings: { showroom: unknown }[] }>(res)).listings;
    expect(car!.showroom).toEqual({
      name: "Wheelersgate Automotives",
      phone: "+601100000404",
      address: { en: KD_ADDRESS, ms: KD_ADDRESS, "zh-CN": KD_ADDRESS },
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(KD_ADDRESS)}`,
    });
  });

  it("leaves WG Detailing without one", async () => {
    const { rows } = await pg.owner.query("SELECT phone, address, map_url FROM company WHERE code = 'wg_detailing'");
    expect(rows).toEqual([{ phone: null, address: null, map_url: null }]);
  });
});
