import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { Garage, OwnedVehicleDetail, Problem, VehicleSummary } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { normalisePlate } from "../src/plate.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { makeCustomer, makeVehicle } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);

let member: Awaited<ReturnType<typeof signInByOtp>>;

beforeAll(async () => {
  member = await signInByOtp(t, pg.db);
});

const add = (cookie: string | undefined, body: unknown, site: "club" | "admin" | "root" = "club") =>
  t.post(site, "/api/club/vehicles", { cookie, body });
const garageOf = async (cookie: string) =>
  ((await (await t.get("club", "/api/club/vehicles", { cookie })).json()) as z.infer<typeof Garage>).vehicles;
const slugOf = async (res: Response) => ((await res.json()) as z.infer<typeof Problem>).type;
const vehiclesWithPlate = (plate: string) =>
  pg.db
    .select()
    .from(s.vehicle)
    .where(eq(s.vehicle.plateNormalised, normalisePlate(plate)));

const city = { plate: " wxy  4401 ", make: "Honda", model: "City", colour: "Meteoroid Grey", sizeClass: "S" };

describe("POST /api/club/vehicles", () => {
  it("adds the Vehicle to the Member's Garage with a tidied plate", async () => {
    const res = await add(member.cookie, city);
    expect(res.status).toBe(201);
    const body = (await res.json()) as z.infer<typeof VehicleSummary>;
    expect(body).toEqual({
      id: expect.any(String),
      plate: "WXY 4401",
      make: "Honda",
      model: "City",
      colour: "Meteoroid Grey",
      year: null,
      sizeClass: "S",
      ownership: "owned",
      warranties: [],
      careReminder: null,
    });
    expect(await garageOf(member.cookie)).toContainEqual(body);

    const detail = await t.get("club", `/api/club/vehicles/${body.id}`, { cookie: member.cookie });
    expect((await detail.json()) as z.infer<typeof OwnedVehicleDetail>).toEqual({
      ...body,
      jobs: [],
      jobsNextCursor: null,
      careReminder: null,
    });
    const [row] = await pg.db.select().from(s.vehicle).where(eq(s.vehicle.id, body.id));
    expect(row).toMatchObject({ ownerCustomerId: member.me.customerId, isStock: false, plateNormalised: "WXY4401" });
  });

  it("leaves the colour out when it isn't given", async () => {
    const res = await add(member.cookie, { plate: "VAA 7", make: "Perodua", model: "Axia", sizeClass: "S" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ plate: "VAA 7", colour: null });
  });

  it("audits the new Vehicle against the Member", async () => {
    const someone = await signInByOtp(t, pg.db);
    const res = await add(someone.cookie, { ...city, plate: "VAB 1101" });
    const { id } = (await res.json()) as { id: string };
    const { rows } = await pg.owner.query(
      `SELECT actor_login_id, customer_id, target_type, target_id, after, ip_hash
         FROM audit_log WHERE action = 'vehicle.add' AND target_id = $1`,
      [id],
    );
    expect(rows).toEqual([
      {
        actor_login_id: someone.me.id,
        customer_id: someone.me.customerId,
        target_type: "vehicle",
        target_id: id,
        after: { plate: "VAB 1101", make: "Honda", model: "City", colour: "Meteoroid Grey", sizeClass: "S" },
        ip_hash: expect.any(String),
      },
    ]);
  });

  it("refuses a plate already in the Member's own Garage, however it's typed", async () => {
    const someone = await signInByOtp(t, pg.db);
    expect((await add(someone.cookie, { ...city, plate: "VAC 2202" })).status).toBe(201);
    for (const plate of ["VAC 2202", "vac2202", "vac-2202"]) {
      const res = await add(someone.cookie, { ...city, plate, model: "Jazz" });
      expect(res.status, plate).toBe(409);
      expect(await slugOf(res)).toBe("/problems/already-in-garage");
    }
    expect(await garageOf(someone.cookie)).toHaveLength(1);
    expect(await vehiclesWithPlate("VAC2202")).toHaveLength(1);
  });

  describe("a plate in someone else's Garage", () => {
    let seller: Awaited<ReturnType<typeof makeCustomer>>;
    let theirs: Awaited<ReturnType<typeof makeVehicle>>;
    let buyer: Awaited<ReturnType<typeof signInByOtp>>;
    let res: Response;
    let text: string;

    beforeAll(async () => {
      seller = await makeCustomer(pg.db, { name: "Seller Test" });
      theirs = await makeVehicle(pg.db, seller.id, { plate: "VCD 3303", make: "Toyota", model: "Vios" });
      buyer = await signInByOtp(t, pg.db);
      res = await add(buyer.cookie, { plate: "vcd3303", make: "Toyota", model: "Yaris", sizeClass: "M" });
      text = await res.text();
    });

    it("is held for the Member, showing the plate and nothing else about the Vehicle or its owner", async () => {
      expect(res.status).toBe(201);
      expect(JSON.parse(text)).toEqual({ id: theirs.id, plate: "VCD 3303", ownership: "held" });
      const digits = seller.phone.replace(/\D/g, "");
      for (const secret of [seller.id, seller.name, seller.phone, digits, "Vios"]) expect(text).not.toContain(secret);
      expect(await garageOf(buyer.cookie)).toEqual([{ id: theirs.id, plate: "VCD 3303", ownership: "held" }]);
    });

    it("records a held Ownership Transfer and leaves the Vehicle with its owner", async () => {
      const transfers = await pg.db
        .select()
        .from(s.ownershipTransfer)
        .where(eq(s.ownershipTransfer.vehicleId, theirs.id));
      expect(transfers).toEqual([
        expect.objectContaining({
          fromCustomerId: seller.id,
          toCustomerId: buyer.me.customerId,
          status: "held",
          confirmedAt: null,
        }),
      ]);
      const [row] = await pg.db.select().from(s.vehicle).where(eq(s.vehicle.id, theirs.id));
      expect(row).toMatchObject({ ownerCustomerId: seller.id, model: "Vios", sizeClass: "M" });
      expect(await vehiclesWithPlate("VCD3303")).toHaveLength(1);

      const { rows } = await pg.owner.query(
        `SELECT actor_login_id, customer_id, target_type, target_id, after
           FROM audit_log WHERE action = 'vehicle.transfer.hold' AND target_id = $1`,
        [transfers[0]!.id],
      );
      expect(rows).toEqual([
        {
          actor_login_id: buyer.me.id,
          customer_id: buyer.me.customerId,
          target_type: "ownership_transfer",
          target_id: transfers[0]!.id,
          after: { status: "held", vehicleId: theirs.id },
        },
      ]);
    });

    it("isn't held twice for the same Member", async () => {
      const again = await add(buyer.cookie, { plate: "VCD 3303", make: "Toyota", model: "Yaris", sizeClass: "M" });
      expect(again.status).toBe(409);
      expect(await slugOf(again)).toBe("/problems/already-in-garage");
      expect(
        await pg.db.select().from(s.ownershipTransfer).where(eq(s.ownershipTransfer.vehicleId, theirs.id)),
      ).toHaveLength(1);
    });
  });

  it("lets several Members hold a claim on the same plate", async () => {
    const seller = await makeCustomer(pg.db);
    const theirs = await makeVehicle(pg.db, seller.id, { plate: "VCE 3404" });
    const first = await signInByOtp(t, pg.db);
    const second = await signInByOtp(t, pg.db);
    const body = { plate: "VCE 3404", make: "Toyota", model: "Vios", sizeClass: "M" };
    expect((await add(first.cookie, body)).status).toBe(201);
    expect((await add(second.cookie, body)).status).toBe(201);
    const claims = await pg.db.select().from(s.ownershipTransfer).where(eq(s.ownershipTransfer.vehicleId, theirs.id));
    expect(claims.map((c) => [c.toCustomerId, c.status]).sort()).toEqual(
      [
        [first.me.customerId, "held"],
        [second.me.customerId, "held"],
      ].sort(),
    );
  });

  it("refuses a Wheelersgate Stock plate without saying why, and holds nothing", async () => {
    const [stock] = await pg.db
      .insert(s.vehicle)
      .values({ plate: "VEF 4404", make: "Mazda", model: "CX-5", sizeClass: "L", isStock: true })
      .returning();
    const someone = await signInByOtp(t, pg.db);
    const res = await add(someone.cookie, { plate: "vef4404", make: "Mazda", model: "CX-5", sizeClass: "L" });
    expect(res.status).toBe(422);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ type: "/problems/vehicle-not-addable" });
    expect(text.toLowerCase()).not.toContain("stock");
    expect(text).not.toContain(stock!.id);
    expect(await pg.db.select().from(s.ownershipTransfer).where(eq(s.ownershipTransfer.vehicleId, stock!.id))).toEqual(
      [],
    );
    expect(await garageOf(someone.cookie)).toEqual([]);
  });

  it("makes one Vehicle when the same plate is added twice at once", async () => {
    const someone = await signInByOtp(t, pg.db);
    const body = { plate: "VFG 5050", make: "Honda", model: "Jazz", sizeClass: "S" };
    const replies = await Promise.all([add(someone.cookie, body), add(someone.cookie, body)]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await vehiclesWithPlate("VFG 5050")).toHaveLength(1);
  });

  it("rejects missing, malformed and unknown fields and adds nothing", async () => {
    const someone = await signInByOtp(t, pg.db);
    const good = { plate: "VGH 5505", make: "Proton", model: "X50", sizeClass: "M" };
    const cases: [unknown, string][] = [
      [{ ...good, plate: undefined }, "plate"],
      [{ ...good, plate: "   " }, "plate"],
      [{ ...good, plate: "--" }, "plate"],
      [{ ...good, plate: "VGH 5505 ABCDEFGHIJK" }, "plate"],
      [{ ...good, plate: "VGH_5505" }, "plate"],
      [{ ...good, make: "  " }, "make"],
      [{ ...good, model: "" }, "model"],
      [{ ...good, model: "M".repeat(61) }, "model"],
      [{ ...good, colour: "" }, "colour"],
      [{ ...good, sizeClass: "XXL" }, "sizeClass"],
      [{ ...good, sizeClass: undefined }, "sizeClass"],
      [{ ...good, year: 2020 }, ""],
      [{ ...good, ownerCustomerId: member.me.customerId }, ""],
    ];
    for (const [body, path] of cases) {
      const res = await add(someone.cookie, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      const problem = (await res.json()) as z.infer<typeof Problem> & { errors: { path: string }[] };
      expect(problem.type).toBe("/problems/validation");
      expect(
        problem.errors.map((e) => e.path),
        JSON.stringify(body),
      ).toContain(path);
    }
    expect(await garageOf(someone.cookie)).toEqual([]);
  });

  it("is refused with no session, on the other sites, and to Staff", async () => {
    const body = { plate: "VJK 6606", make: "Honda", model: "HR-V", sizeClass: "M" };
    expect((await add(undefined, body)).status).toBe(401);
    expect((await add(member.cookie, body, "admin")).status).toBe(403);
    expect((await add(member.cookie, body, "root")).status).toBe(403);
    const owner = await makeStaff(pg.db, "owner", null);
    const staff = await signInStaff(t, owner.email!);
    expect((await add(staff, body)).status).toBe(401);
    expect((await add(staff, body, "admin")).status).toBe(403);
    expect(await vehiclesWithPlate("VJK6606")).toEqual([]);
  });
});
