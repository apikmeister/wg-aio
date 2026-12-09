import { eq } from "drizzle-orm";
import jsQRModule from "jsqr";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubHome, Garage, OwnedVehicleDetail, Problem, VehicleDetail } from "@wg/contract";
import { resolveCheckInToken, revokeCheckInQr } from "../src/club/check-in-qr.js";
import * as s from "../src/db/schema/index.js";
import { createDemoReset } from "../src/demo/reset.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO } from "./demo-support.js";
import { fakePhone, makeCustomer, makeVehicle, sourceKey } from "./fixtures.js";
import { config } from "./support.js";

// jsqr ships CommonJS typed as an ES default export
const jsQR = jsQRModule as unknown as typeof jsQRModule.default;

const pg = useDb();
const t = authApp(pg);

const AHMAD = "+601100001001";
const RAJESH = "+601100001004";

let ahmad: string;
let rajesh: string;

beforeAll(async () => {
  const reset = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  const result = await reset({ clientIp: "203.0.113.7" });
  expect(result.ok).toBe(true);
  ahmad = (await signInByOtp(t, pg.db, AHMAD)).cookie;
  rajesh = (await signInByOtp(t, pg.db, RAJESH)).cookie;
}, 180_000);

const customerIdOf = async (phone: string) =>
  (await pg.db.select({ id: s.customer.id }).from(s.customer).where(eq(s.customer.phone, phone)))[0]!.id;

const home = async (cookie: string) => {
  const res = await t.get("club", "/api/club/home", { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as z.infer<typeof ClubHome>;
};

const ownedCars = <T extends { ownership: string }>(vehicles: T[]) =>
  vehicles.filter((v): v is Extract<T, { ownership: "owned" }> => v.ownership === "owned");

describe("GET /api/club/home", () => {
  it("shows Ahmad's Gold Tier, Points and two cars at the story start", async () => {
    const body = await home(ahmad);
    expect(body.tier).toBe("gold");
    expect(body.points).toMatchObject({ qualifying: 9140, spendable: 3460, pending: 0, soonestAvailable: null });
    expect(body.points.soonestExpiry?.expiresAt).toMatch(/^2028-01-/);
    expect(body.points.nextTier).toEqual({ tier: "platinum", qualifying: 10000 });
    expect(body.nextVisit).toBeNull();
    expect(body.vehicles).toHaveLength(2);
    const cars = ownedCars(body.vehicles).map((v) => [v.make, v.model, v.sizeClass, v.plate, v.ownership]);
    expect(cars).toEqual(
      expect.arrayContaining([
        ["Honda", "Civic FE", "M", "WXY 8812", "owned"],
        ["BMW", expect.stringMatching(/^X5/), "L", expect.any(String), "owned"],
      ]),
    );
    expect(cars).toHaveLength(2);
    const x5 = ownedCars(body.vehicles).find((v) => v.make === "BMW");
    expect(x5?.warranties).toEqual([expect.objectContaining({ endsOn: expect.stringMatching(/^2030-11-/) })]);
  });

  it("shows Rajesh at Silver with 1,240 Points, 400 of them expiring 20 Dec 2026", async () => {
    const body = await home(rajesh);
    expect(body.tier).toBe("silver");
    expect(body.points).toMatchObject({ spendable: 1240, pending: 0 });
    expect(body.points.soonestExpiry).toEqual({ points: 400, expiresAt: expect.stringMatching(/^2026-12-20/) });
    expect(body.points.nextTier).toEqual({ tier: "gold", qualifying: 3000 });
    expect(body.vehicles).toHaveLength(1);
    expect(ownedCars(body.vehicles).map((v) => [v.make, v.sizeClass, v.ownership])).toEqual([
      ["Perodua", "S", "owned"],
    ]);
  });
});

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const qr = (cookie: string, bookingId: string) => t.get("club", `/api/club/bookings/${bookingId}/qr`, { cookie });

// renders the SVG and reads the QR back, the way the check-in webcam would
async function scan(svg: string) {
  const { data, info } = await sharp(Buffer.from(svg))
    .resize(400, 400)
    .flatten({ background: "#fff" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const found = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  if (!found) throw new Error("no QR in the SVG");
  return found.data;
}

describe("the check-in QR", () => {
  let visitor: Awaited<ReturnType<typeof signInByOtp>>;
  let bookingId: string;

  beforeAll(async () => {
    // someone from the background data with a confirmed Booking on the story day
    const { rows } = await pg.owner.query<{ id: string; phone: string }>(
      `SELECT b.id, c.phone FROM booking b JOIN customer c ON c.id = b.customer_id
        WHERE b.status = 'confirmed' AND lower(b.time_range) >= '2026-12-12T00:00Z'
        ORDER BY lower(b.time_range), b.id LIMIT 1`,
    );
    bookingId = rows[0]!.id;
    visitor = await signInByOtp(t, pg.db, rows[0]!.phone);
  });

  it("shows the Booking as the next visit on the home page", async () => {
    expect((await home(visitor.cookie)).nextVisit).toMatchObject({ id: bookingId, status: "confirmed" });
  });

  it("is an SVG of an opaque token that resolves back to the Booking and its Customer", async () => {
    const res = await qr(visitor.cookie, bookingId);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^image\/svg\+xml/);
    const svg = await res.text();
    const token = await scan(svg);

    const customerId = visitor.me.customerId!;
    const digits = visitor.phone.replace(/\D/g, "");
    for (const text of [svg, token]) {
      expect(text).not.toMatch(UUID);
      for (const secret of [customerId, visitor.me.id, bookingId, digits, digits.slice(-7), visitor.phone]) {
        expect(text).not.toContain(secret);
      }
    }
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await resolveCheckInToken(pg.db, token)).toEqual({ bookingId, customerId });

    // only a hash is kept
    const { rows } = await pg.owner.query("SELECT to_jsonb(b)::text AS row FROM booking b WHERE id = $1", [bookingId]);
    expect(rows[0].row).not.toContain(token);
    expect(rows[0].row).not.toContain(Buffer.from(token).toString("hex"));
  });

  it("is the same SVG and token on every fetch", async () => {
    const first = await (await qr(visitor.cookie, bookingId)).text();
    const second = await (await qr(visitor.cookie, bookingId)).text();
    expect(second).toBe(first);
    expect(await resolveCheckInToken(pg.db, await scan(second))).toEqual({
      bookingId,
      customerId: visitor.me.customerId,
    });
  });

  it("stops resolving once revoked, and the next fetch gives a new token that works", async () => {
    const old = await scan(await (await qr(visitor.cookie, bookingId)).text());
    await revokeCheckInQr(pg.db, config.authSecret, bookingId);
    expect(await resolveCheckInToken(pg.db, old)).toBeUndefined();
    const fresh = await scan(await (await qr(visitor.cookie, bookingId)).text());
    expect(fresh).not.toBe(old);
    expect(await resolveCheckInToken(pg.db, fresh)).toEqual({ bookingId, customerId: visitor.me.customerId });
  });

  it("doesn't resolve for a cancelled Booking", async () => {
    const token = await scan(await (await qr(visitor.cookie, bookingId)).text());
    await pg.owner.query("UPDATE booking SET status = 'cancelled' WHERE id = $1", [bookingId]);
    try {
      expect(await resolveCheckInToken(pg.db, token)).toBeUndefined();
    } finally {
      await pg.owner.query("UPDATE booking SET status = 'confirmed' WHERE id = $1", [bookingId]);
    }
  });

  it("resolves nothing for a made-up or malformed token", async () => {
    expect(await resolveCheckInToken(pg.db, "A".repeat(43))).toBeUndefined();
    expect(await resolveCheckInToken(pg.db, "booking-qr:story")).toBeUndefined();
    expect(await resolveCheckInToken(pg.db, "")).toBeUndefined();
  });

  it("is 404 for someone else's Booking, the same as a missing one", async () => {
    const theirs = await qr(ahmad, bookingId);
    const missing = await qr(ahmad, "0190a000-0000-7000-8000-000000000000");
    expect(theirs.status).toBe(404);
    expect(missing.status).toBe(404);
  });

  it("is refused for a Booking that is no longer waiting for check-in", async () => {
    const { rows } = await pg.owner.query<{ id: string }>(
      "SELECT id FROM booking WHERE customer_id = $1 AND status = 'checked_in' LIMIT 1",
      [await customerIdOf(AHMAD)],
    );
    expect((await qr(ahmad, rows[0]!.id)).status).toBe(409);
  });
});

describe("refusals and validation", () => {
  const SOME_ID = "0190a000-0000-7000-8000-000000000000";
  const paths = [
    "/api/club/home",
    "/api/club/vehicles",
    `/api/club/vehicles/${SOME_ID}`,
    `/api/club/bookings/${SOME_ID}/qr`,
  ];

  it("refuses every endpoint without a session", async () => {
    for (const path of paths) expect((await t.get("club", path)).status, path).toBe(401);
  });

  it("refuses a Staff session, even the Owner's", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const cookie = await signInStaff(t, owner.email!);
    for (const path of paths) expect((await t.get("club", path, { cookie })).status, path).toBe(401);
  });

  it("refuses a Staff member's admin session on the club site, though they're a Customer too", async () => {
    const ahmadLogin = (await pg.db.select().from(s.login).where(eq(s.login.phone, AHMAD)))[0]!;
    const branchId = (await pg.db.select({ id: s.branch.id }).from(s.branch).limit(1))[0]!.id;
    const desk = await makeStaff(pg.db, "front_desk", branchId, {
      phone: fakePhone(9002),
      email: "desk9002@example.test",
    });
    const customer = await signInByOtp(t, pg.db, desk.phone!);
    const adminCookie = await signInStaff(t, desk.email!);
    expect(customer.me.customerId).not.toBe(ahmadLogin.customerId);
    for (const path of paths) expect((await t.get("club", path, { cookie: adminCookie })).status, path).toBe(401);
    // their club session sees their own home, nobody else's
    expect((await home(customer.cookie)).vehicles).toEqual([]);
  });

  it("refuses a club session on the other sites", async () => {
    for (const site of ["admin", "root"] as const) {
      for (const path of paths) expect((await t.get(site, path, { cookie: ahmad })).status, path).toBe(403);
    }
  });

  it("rejects ids that aren't uuids and unknown query fields", async () => {
    for (const path of ["/api/club/vehicles/not-a-uuid", "/api/club/bookings/123/qr"]) {
      const res = await t.get("club", path, { cookie: ahmad });
      expect(res.status, path).toBe(400);
      expect(((await res.json()) as z.infer<typeof Problem>).type).toBe("/problems/validation");
    }
    for (const path of paths)
      expect((await t.get("club", `${path}?customerId=${SOME_ID}`, { cookie: ahmad })).status, path).toBe(400);
  });
});

const vehicles = (cookie: string) => t.get("club", "/api/club/vehicles", { cookie });
const vehicle = (cookie: string, id: string) => t.get("club", `/api/club/vehicles/${id}`, { cookie });
const garageOf = async (cookie: string) => ((await (await vehicles(cookie)).json()) as z.infer<typeof Garage>).vehicles;

describe("the Garage", () => {
  it("lists the same cars as the home page", async () => {
    const res = await vehicles(ahmad);
    expect(res.status).toBe(200);
    expect(((await res.json()) as z.infer<typeof Garage>).vehicles).toEqual((await home(ahmad)).vehicles);
  });

  it("shows Rajesh's Myvi with its coating Job and the overdue Care Reminder", async () => {
    const myvi = (await garageOf(rajesh))[0]!;
    const res = await vehicle(rajesh, myvi.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as z.infer<typeof OwnedVehicleDetail>;
    expect(body).toMatchObject({ id: myvi.id, make: "Perodua", sizeClass: "S", ownership: "owned" });
    expect(body.careReminder).toEqual({ dueOn: "2026-09-02", paused: false });
    expect(body.jobs).toEqual([
      expect.objectContaining({
        step: "collected",
        start: expect.stringMatching(/^2026-06-02T02:00/),
        branch: expect.objectContaining({ code: "chr" }),
        services: [expect.objectContaining({ en: "Basic Polish" }), expect.objectContaining({ en: "Ceramic Coating" })],
      }),
    ]);
  });

  it("shows a plate held from someone else's Garage as held, and nothing else about the car", async () => {
    const myvi = (await garageOf(rajesh))[0]!;
    const buyer = await signInByOtp(t, pg.db, fakePhone(9001));
    await pg.db.insert(s.ownershipTransfer).values({
      vehicleId: myvi.id,
      fromCustomerId: await customerIdOf(RAJESH),
      toCustomerId: buyer.me.customerId!,
      status: "held",
    });

    const held = { id: myvi.id, plate: "BNM 4417", ownership: "held" };
    expect(await garageOf(buyer.cookie)).toEqual([held]);
    expect((await home(buyer.cookie)).vehicles).toEqual([held]);
    const res = await vehicle(buyer.cookie, myvi.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(held);
    // still Rajesh's until a branch confirms it
    expect((await garageOf(rajesh)).map((v) => [v.id, v.ownership])).toEqual([[myvi.id, "owned"]]);
    expect(await (await vehicle(rajesh, myvi.id)).json()).toMatchObject({
      make: "Perodua",
      ownership: "owned",
      jobs: [expect.anything()],
    });
  });

  it("hands the Jobs, Warranties and Care Reminder to the new owner after a confirmed transfer", async () => {
    const seller = await makeCustomer(pg.db, { phone: fakePhone(9003), name: "Seller Test" });
    const car = await makeVehicle(pg.db, seller.id);
    const [bay] = await pg.db.select().from(s.bay).limit(1);
    const [old] = await pg.db
      .insert(s.job)
      .values({
        code: "JTRANSFER1",
        branchId: bay!.branchId,
        bayId: bay!.id,
        customerId: seller.id,
        vehicleId: car.id,
        step: "collected",
        sizeClass: "M",
        mileageKm: 51000,
        occupiedRange: "[2026-08-03 09:00+08,2026-08-03 17:00+08)",
        collectedAt: new Date("2026-08-03T10:00:00Z"),
      })
      .returning();
    await pg.db.insert(s.warranty).values({
      vehicleId: car.id,
      jobId: old!.id,
      product: "SunTek PPF",
      coverage: "Full body",
      startsOn: "2026-08-03",
      endsOn: "2031-08-03",
    });
    await pg.db.insert(s.careReminder).values({ vehicleId: car.id, dueOn: "2026-11-03", paused: true });
    await pg.db.insert(s.pointsLot).values({
      customerId: seller.id,
      companyId: (await pg.db.select({ id: s.company.id }).from(s.company).limit(1))[0]!.id,
      category: "job_payment",
      amount: 500,
      remaining: 500,
      earnedAt: new Date("2026-08-03T10:00:00Z"),
      availableAt: new Date("2026-08-10T10:00:00Z"),
      expiresAt: new Date("2028-08-03T10:00:00Z"),
      qualifying: true,
      status: "available",
      jobId: old!.id,
      sourceKey: sourceKey(),
    });

    const buyer = await signInByOtp(t, pg.db, fakePhone(9004));
    await pg.db.insert(s.ownershipTransfer).values({
      vehicleId: car.id,
      fromCustomerId: seller.id,
      toCustomerId: buyer.me.customerId!,
      status: "confirmed",
      confirmedAt: new Date("2026-12-01T03:00:00Z"),
    });
    await pg.db.update(s.vehicle).set({ ownerCustomerId: buyer.me.customerId! }).where(eq(s.vehicle.id, car.id));

    const res = await vehicle(buyer.cookie, car.id);
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = JSON.parse(text) as z.infer<typeof VehicleDetail>;
    expect(body).toMatchObject({
      id: car.id,
      ownership: "owned",
      warranties: [{ product: "SunTek PPF", coverage: "Full body", startsOn: "2026-08-03", endsOn: "2031-08-03" }],
      jobs: [{ id: old!.id, code: "JTRANSFER1", step: "collected", services: [] }],
      careReminder: { dueOn: "2026-11-03", paused: true },
    });
    // the car's history, never the seller's
    const digits = seller.phone.replace(/\D/g, "");
    for (const secret of [seller.id, seller.name, seller.phone, digits]) expect(text).not.toContain(secret);
    expect((await home(buyer.cookie)).vehicles).toEqual([
      expect.objectContaining({ id: car.id, ownership: "owned", warranties: [expect.anything()] }),
    ]);
  });

  it("answers someone else's car exactly like a car that doesn't exist", async () => {
    const myvi = (await garageOf(rajesh))[0]!;
    const theirs = await vehicle(ahmad, myvi.id);
    const missing = await vehicle(ahmad, "0190a000-0000-7000-8000-000000000000");
    expect(theirs.status).toBe(404);
    expect(missing.status).toBe(404);
    const shape = async (res: Response) => {
      const { type, title, status } = (await res.json()) as z.infer<typeof Problem>;
      return { type, title, status };
    };
    expect(await shape(theirs)).toEqual(await shape(missing));
  });
});

describe("Pending Points", () => {
  // beat 6: the Civic is Collected at 20:30 and earns 1,121 Points, spendable 7 days later
  it("shows Ahmad's 1,121 Points pending, available 19 Dec at 20:30", async () => {
    const ahmadId = await customerIdOf(AHMAD);
    const [lot] = await pg.db.select().from(s.pointsLot).where(eq(s.pointsLot.customerId, ahmadId)).limit(1);
    const collected = new Date("2026-12-12T12:30:00Z");
    await pg.db.insert(s.pointsLot).values({
      customerId: ahmadId,
      companyId: lot!.companyId,
      category: "job_payment",
      amount: 1121,
      remaining: 1121,
      earnedAt: collected,
      availableAt: new Date("2026-12-19T12:30:00Z"),
      expiresAt: new Date("2028-12-12T12:30:00Z"),
      qualifying: true,
      status: "pending",
      sourceKey: sourceKey(),
    });
    await pg.db
      .update(s.customer)
      .set({ pointsBalance: 1460, pointsPending: 1121, qualifyingPoints12m: 10261, tier: "platinum" })
      .where(eq(s.customer.id, ahmadId));

    // read at 20:30, once the Points are earned
    t.advance(collected.getTime() - t.now().getTime());
    const { points } = await home(ahmad);
    expect(points).toMatchObject({ spendable: 1460, pending: 1121, qualifying: 10261 });
    expect(points.soonestAvailable).toEqual({ points: 1121, availableAt: "2026-12-19T12:30:00.000Z" });
  });
});
