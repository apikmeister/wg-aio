import { eq } from "drizzle-orm";
import jsQRModule from "jsqr";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { ClubHome, Garage, Problem, VehicleDetail } from "@wg/contract";
import { resolveCheckInToken } from "../src/club/check-in-qr.js";
import * as s from "../src/db/schema/index.js";
import { createDemoReset } from "../src/demo/reset.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO } from "./demo-support.js";
import { fakePhone } from "./fixtures.js";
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

describe("GET /api/club/home", () => {
  it("shows Ahmad's Gold Tier, Points and two cars at the story start", async () => {
    const body = await home(ahmad);
    expect(body.tier).toBe("gold");
    expect(body.points).toMatchObject({ qualifying: 9140, spendable: 3460, pending: 0 });
    expect(body.points.soonestExpiry?.expiresAt).toMatch(/^2028-01-/);
    expect(body.points.nextTier).toEqual({ tier: "platinum", qualifying: 10000 });
    expect(body.nextVisit).toBeNull();
    const cars = body.vehicles.map((v) => [v.make, v.model, v.sizeClass, v.plate, v.ownership]);
    expect(cars).toEqual(
      expect.arrayContaining([
        ["Honda", "Civic FE", "M", "WXY 8812", "owned"],
        ["BMW", expect.stringMatching(/^X5/), "L", expect.any(String), "owned"],
      ]),
    );
    expect(cars).toHaveLength(2);
    const x5 = body.vehicles.find((v) => v.make === "BMW");
    expect(x5?.warranties).toEqual([expect.objectContaining({ endsOn: expect.stringMatching(/^2030-11-/) })]);
  });

  it("shows Rajesh at Silver with 1,240 Points, 400 of them expiring 20 Dec 2026", async () => {
    const body = await home(rajesh);
    expect(body.tier).toBe("silver");
    expect(body.points).toMatchObject({ spendable: 1240, pending: 0 });
    expect(body.points.soonestExpiry).toEqual({ points: 400, expiresAt: expect.stringMatching(/^2026-12-20/) });
    expect(body.points.nextTier).toEqual({ tier: "gold", qualifying: 3000 });
    expect(body.vehicles.map((v) => [v.make, v.sizeClass, v.ownership])).toEqual([["Perodua", "S", "owned"]]);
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
        WHERE b.status = 'confirmed' AND lower(b.time_range) >= '2026-12-12T00:30Z'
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

  it("is reissued on every fetch, and the old token stops resolving", async () => {
    const first = await scan(await (await qr(visitor.cookie, bookingId)).text());
    const second = await scan(await (await qr(visitor.cookie, bookingId)).text());
    expect(second).not.toBe(first);
    expect(await resolveCheckInToken(pg.db, first)).toBeUndefined();
    expect(await resolveCheckInToken(pg.db, second)).toEqual({ bookingId, customerId: visitor.me.customerId });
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
    const body = (await res.json()) as z.infer<typeof VehicleDetail>;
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

  it("shows a plate held from someone else's Garage as held, without its history", async () => {
    const myvi = (await garageOf(rajesh))[0]!;
    const buyer = await signInByOtp(t, pg.db, fakePhone(9001));
    await pg.db.insert(s.ownershipTransfer).values({
      vehicleId: myvi.id,
      fromCustomerId: await customerIdOf(RAJESH),
      toCustomerId: buyer.me.customerId!,
      status: "held",
    });

    const garage = await garageOf(buyer.cookie);
    expect(garage).toEqual([
      expect.objectContaining({ id: myvi.id, plate: "BNM 4417", ownership: "held", warranties: [] }),
    ]);
    const res = await vehicle(buyer.cookie, myvi.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ownership: "held", jobs: [], careReminder: null });
    // still Rajesh's until a branch confirms it
    expect((await garageOf(rajesh)).map((v) => [v.id, v.ownership])).toEqual([[myvi.id, "owned"]]);
    expect(((await (await vehicle(rajesh, myvi.id)).json()) as z.infer<typeof VehicleDetail>).jobs).toHaveLength(1);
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
