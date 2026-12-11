import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type {
  BookingAvailability,
  BookingDetail,
  BookingOptions,
  ClubBranches,
  ClubHome,
  ClubQuotationRequestList,
  ClubRewards,
  Garage,
  NotificationPage,
  OwnedVehicleDetail,
  Problem,
  Quotation,
} from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { createDemoReset } from "../src/demo/reset.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO } from "./demo-support.js";
import { fakePhone, makeVehicle } from "./fixtures.js";
import { config } from "./support.js";

const pg = useDb();
const t = authApp(pg);

const RAJESH = "+601100001004";
const LIM = "+601100001005";
const FARAH = "+601100001006";

let rajesh: string;
let farah: string;
let lim: string;

beforeAll(async () => {
  const reset = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  expect((await reset({ clientIp: "203.0.113.7" })).ok).toBe(true);
  rajesh = (await signInByOtp(t, pg.db, RAJESH)).cookie;
  farah = (await signInByOtp(t, pg.db, FARAH)).cookie;
  lim = (await signInByOtp(t, pg.db, LIM)).cookie;
}, 180_000);

const read = async <T>(cookie: string, path: string) => {
  const res = await t.get("club", path, { cookie });
  expect(res.status, path).toBe(200);
  return (await res.json()) as T;
};
const home = (cookie: string) => read<z.infer<typeof ClubHome>>(cookie, "/api/club/home");
const rewards = (cookie: string) => read<z.infer<typeof ClubRewards>>(cookie, "/api/club/rewards");
const garage = (cookie: string) => read<z.infer<typeof Garage>>(cookie, "/api/club/vehicles");

// moves the Demo Clock for the reads inside, then puts it back
async function atDemoTime(at: Date, reads: () => Promise<void>) {
  const [row] = await pg.db.select({ offset: s.demoState.clockOffsetMs }).from(s.demoState);
  const set = (ms: number) => pg.owner.query("UPDATE demo_state SET clock_offset_ms = $1 WHERE id = 1", [ms]);
  await set(at.getTime() - t.now().getTime());
  try {
    await reads();
  } finally {
    await set(row!.offset);
  }
}

const owned = <T extends { ownership: string }>(vehicles: T[]) =>
  vehicles.filter((v): v is Extract<T, { ownership: "owned" }> => v.ownership === "owned");

describe("the Care Reminder on each car", () => {
  it("marks Rajesh's Myvi overdue on Home, in the Garage and on the car", async () => {
    const overdue = { dueOn: "2026-09-02", paused: false, overdue: true };
    const [myvi] = owned((await home(rajesh)).vehicles);
    expect(myvi).toMatchObject({ plate: "BNM 4417", careReminder: overdue });
    expect(owned((await garage(rajesh)).vehicles)[0]).toMatchObject({ plate: "BNM 4417", careReminder: overdue });
    const detail = await read<z.infer<typeof OwnedVehicleDetail>>(rajesh, `/api/club/vehicles/${myvi!.id}`);
    expect(detail.careReminder).toEqual(overdue);
  });

  it("goes by the Demo Clock: on 2 Sept the Myvi is due, not overdue", async () => {
    await atDemoTime(new Date("2026-09-02T02:00:00Z"), async () => {
      const [myvi] = owned((await home(rajesh)).vehicles);
      expect(myvi!.careReminder).toEqual({ dueOn: "2026-09-02", paused: false, overdue: false });
      expect(owned((await garage(rajesh)).vehicles)[0]!.careReminder?.overdue).toBe(false);
    });
  });
});

// the seeded Branch lines, which also take WhatsApp
const CONTACT = {
  kd: { phone: "+601100000101", whatsapp: "+601100000101" },
  chr: { phone: "+601100000202", whatsapp: "+601100000202" },
  okr: { phone: "+601100000303", whatsapp: "+601100000303" },
};

describe("a Branch's contact", () => {
  it("gives every Branch's phone and WhatsApp number", async () => {
    const { branches } = await read<z.infer<typeof ClubBranches>>(rajesh, "/api/club/branches");
    expect(Object.fromEntries(branches.map((b) => [b.code, { phone: b.phone, whatsapp: b.whatsapp }]))).toEqual(
      CONTACT,
    );
  });
});

type Options = z.infer<typeof BookingOptions>;
const options = (cookie: string, query: string) => read<Options>(cookie, `/api/club/booking/options?${query}`);
const firstCar = async (cookie: string) => owned((await garage(cookie)).vehicles)[0]!;

// the Catalogue's groups, and the Services each seeded Add-on goes with
const GROUPS: Record<string, string> = {
  premium_car_wash: "wash",
  hydro_sealant: "wash",
  basic_polish: "polish_coating",
  fine_polish: "polish_coating",
  ceramic_coating: "polish_coating",
  headlight_restoration: "glass_lights",
  glass_watermark: "glass_lights",
  leather_cleaning: "interior",
  fabric_cleaning: "interior",
  dashboard_trim_carpet: "interior",
  sanitising: "interior",
};
const GOES_WITH: Record<string, string[]> = {
  hydro_sealant: ["premium_car_wash"],
  ceramic_coating: ["basic_polish", "fine_polish"],
};

describe("the booking options", () => {
  it("start at the Branch Lim last went to, Old Klang Road, with its contact, when none is asked for", async () => {
    const car = await firstCar(lim);
    const body = await options(lim, `vehicleId=${car.id}`);
    expect(body.branch).toMatchObject({ code: "okr", ...CONTACT.okr });
    expect(body.branchId).toBe(body.branch.id);
    expect(body.lastBranchId).toBe(body.branch.id);
  });

  it("still name the last-used Branch when another is asked for", async () => {
    const myvi = await firstCar(rajesh);
    const { branches } = await read<z.infer<typeof ClubBranches>>(rajesh, "/api/club/branches");
    const id = (code: string) => branches.find((b) => b.code === code)!.id;
    const body = await options(rajesh, `branchId=${id("kd")}&vehicleId=${myvi.id}`);
    expect(body.branch).toMatchObject({ id: id("kd"), code: "kd", ...CONTACT.kd });
    expect(body.lastBranchId).toBe(id("chr"));
  });

  it("put each Service in a group and name the Services each Add-on goes with", async () => {
    const myvi = await firstCar(rajesh);
    const { services } = await options(rajesh, `vehicleId=${myvi.id}`);
    const codeOf = new Map(services.map((sv) => [sv.id, sv.code]));
    expect(Object.fromEntries(services.map((sv) => [sv.code, sv.group]))).toEqual(GROUPS);
    for (const sv of services) {
      expect(sv.goesWith.map((id) => codeOf.get(id)).sort(), sv.code).toEqual(GOES_WITH[sv.code] ?? []);
    }
  });

  it("asks for a Branch from a Member who has never been to one", async () => {
    const fresh = await signInByOtp(t, pg.db, fakePhone(9101));
    const car = await makeVehicle(pg.db, fresh.me.customerId!);
    const res = await t.get("club", `/api/club/booking/options?vehicleId=${car.id}`, { cookie: fresh.cookie });
    expect(res.status).toBe(400);
    expect(((await res.json()) as z.infer<typeof Problem>).type).toBe("/problems/validation");
  });

  it("answers someone else's car with a 404 before asking for a Branch", async () => {
    const fresh = await signInByOtp(t, pg.db, fakePhone(9104));
    const myvi = await firstCar(rajesh);
    const res = await t.get("club", `/api/club/booking/options?vehicleId=${myvi.id}`, { cookie: fresh.cookie });
    expect(res.status).toBe(404);
  });

  it("go by where Rajesh last went, Cheras, not Kota Damansara where he's booked next", async () => {
    const myvi = await firstCar(rajesh);
    const { branches } = await read<z.infer<typeof ClubBranches>>(rajesh, "/api/club/branches");
    const kd = branches.find((b) => b.code === "kd")!.id;
    const atKd = await options(rajesh, `branchId=${kd}&vehicleId=${myvi.id}`);
    const wash = atKd.services.find((sv) => sv.code === "premium_car_wash")!;
    const free = await read<z.infer<typeof BookingAvailability>>(
      rajesh,
      `/api/club/booking/availability?branchId=${kd}&vehicleId=${myvi.id}&serviceIds=${wash.id}&date=2026-12-14`,
    );
    const res = await t.post("club", "/api/club/bookings", {
      cookie: rajesh,
      body: {
        branchId: kd,
        vehicleId: myvi.id,
        serviceIds: [wash.id],
        start: free.starts[0]!.start,
        ...(atKd.terms && !atKd.terms.acceptedAt ? { acceptTermsVersion: atKd.terms.version } : {}),
      },
    });
    expect(res.status).toBe(201);
    const booked = (await res.json()) as { id: string; status: string };
    // a wash this small takes no Deposit, so it's confirmed at once
    expect(booked.status).toBe("confirmed");

    const body = await options(rajesh, `vehicleId=${myvi.id}`);
    expect(body.branch.code).toBe("chr");
    expect(body.lastBranchId).toBe(body.branch.id);

    // and the Booking itself carries its Branch's contact
    const detail = await read<z.infer<typeof BookingDetail>>(rajesh, `/api/club/bookings/${booked.id}`);
    expect(detail.branch).toMatchObject({ id: kd, code: "kd", ...CONTACT.kd });
  });
});

describe("the change cut-off on availability", () => {
  const availability = async (date: string) => {
    const myvi = await firstCar(rajesh);
    const { services, branchId } = await options(rajesh, `vehicleId=${myvi.id}`);
    const wash = services.find((sv) => sv.code === "premium_car_wash")!;
    return read<z.infer<typeof BookingAvailability>>(
      rajesh,
      `/api/club/booking/availability?branchId=${branchId}&vehicleId=${myvi.id}&serviceIds=${wash.id}&date=${date}`,
    );
  };

  // the Booking Terms let a Member change online up to 24 hours before the start
  it("puts the line 24 hours on from 08:00 on the story day: today's starts inside it, later days' outside", async () => {
    const today = await availability("2026-12-12");
    expect(today).toMatchObject({ cutoffHours: 24, changeViaBranchBefore: "2026-12-13T00:00:00.000Z" });
    expect(today.starts.length).toBeGreaterThan(0);
    expect(today.starts.every((st) => st.start <= today.changeViaBranchBefore)).toBe(true);
    const later = await availability("2026-12-14");
    expect(later.starts.length).toBeGreaterThan(0);
    expect(later.starts.some((st) => st.start <= later.changeViaBranchBefore)).toBe(false);
  });

  it("moves the line with the Demo Clock", async () => {
    await atDemoTime(new Date("2026-12-12T04:00:00Z"), async () => {
      expect((await availability("2026-12-13")).changeViaBranchBefore).toBe("2026-12-13T04:00:00.000Z");
    });
  });
});

describe("the Staff reads that changed", () => {
  const branchOf = async (code: string) =>
    (await pg.db.select({ id: s.branch.id }).from(s.branch).where(eq(s.branch.code, code)))[0]!.id;
  const staffAt = async (role: "front_desk" | "detailer" | "sales", code: string | null) =>
    signInStaff(t, (await makeStaff(pg.db, role, code ? await branchOf(code) : null)).email!);

  it("give Staff the cut-off on availability at their own Branch, and refuse other Branches and roles", async () => {
    const myvi = await firstCar(rajesh);
    const chr = await branchOf("chr");
    const wash = (await options(rajesh, `branchId=${chr}&vehicleId=${myvi.id}`)).services.find(
      (sv) => sv.code === "premium_car_wash",
    )!;
    const path = `/api/admin/booking/availability?branchId=${chr}&sizeClass=S&serviceIds=${wash.id}&date=2026-12-14`;

    const desk = await t.get("admin", path, { cookie: await staffAt("front_desk", "chr") });
    expect(desk.status).toBe(200);
    expect(await desk.json()).toMatchObject({ cutoffHours: 24, changeViaBranchBefore: "2026-12-13T00:00:00.000Z" });

    expect((await t.get("admin", path, { cookie: await staffAt("front_desk", "kd") })).status).toBe(403);
    expect((await t.get("admin", path, { cookie: await staffAt("detailer", "chr") })).status).toBe(403);
    expect((await t.get("admin", path, { cookie: await staffAt("sales", null) })).status).toBe(403);
    // a club session means nothing on the admin site
    expect((await t.get("admin", path, { cookie: rajesh })).status).toBe(401);
  });

  it("give the Quotation's Booking to its own Branch's Staff, and refuse other Branches and roles", async () => {
    const { requests } = await read<z.infer<typeof ClubQuotationRequestList>>(lim, "/api/club/quotation-requests");
    const quoteId = requests.find((r) => r.quotation?.status === "accepted")!.quotation!.id;
    const path = `/api/admin/quotations/${quoteId}`;
    const mine = await read<z.infer<typeof Quotation>>(lim, `/api/club/quotations/${quoteId}`);

    const desk = await t.get("admin", path, { cookie: await staffAt("front_desk", "kd") });
    expect(desk.status).toBe(200);
    expect(await desk.json()).toMatchObject({ bookingId: mine.bookingId });
    expect(mine.bookingId).not.toBeNull();

    // another Branch's Quotation looks like a missing one
    expect((await t.get("admin", path, { cookie: await staffAt("front_desk", "chr") })).status).toBe(404);
    expect((await t.get("admin", path, { cookie: await staffAt("detailer", "kd") })).status).toBe(403);
    expect((await t.get("admin", path, { cookie: await staffAt("sales", null) })).status).toBe(403);
    expect((await t.get("admin", path, { cookie: lim })).status).toBe(401);
  });
});

describe("an accepted Quotation", () => {
  it("leads to its Booking: Lim's Model 3 PPF on 15 Aug at Kota Damansara", async () => {
    const { requests } = await read<z.infer<typeof ClubQuotationRequestList>>(lim, "/api/club/quotation-requests");
    const accepted = requests.filter((r) => r.quotation?.status === "accepted");
    expect(accepted).toHaveLength(1);
    const quote = await read<z.infer<typeof Quotation>>(lim, `/api/club/quotations/${accepted[0]!.quotation!.id}`);
    const { rows } = await pg.owner.query<{ id: string }>(
      `SELECT b.id FROM booking b JOIN vehicle v ON v.id = b.vehicle_id
        WHERE v.plate = 'VMT 3333' AND lower(b.time_range) = '2026-08-15 09:30+08'`,
    );
    expect(rows).toHaveLength(1);
    expect(quote).toMatchObject({ status: "accepted", bookingId: rows[0]!.id });
  });
});

describe("claiming a Customer", () => {
  const NURUL = "+601100001003";
  type Bell = z.infer<typeof NotificationPage>;

  it("tells Nurul her 350 Points are hers on her first sign-in, and Home flags it until it's read", async () => {
    const nurul = (await signInByOtp(t, pg.db, NURUL)).cookie;
    const bell = await read<Bell>(nurul, "/api/club/notifications");
    expect(bell.notifications).toHaveLength(1);
    const [note] = bell.notifications;
    expect(note).toMatchObject({ event: "points.claimed", target: { type: "points", id: null }, readAt: null });
    // her messages are in Bahasa Melayu
    expect(note!.text).toBe("Selamat datang ke WG Club! 350 Mata daripada lawatan lepas anda kini milik anda.");
    expect((await home(nurul)).claim).toEqual({ points: 350, notificationId: note!.id });

    const res = await t.post("club", `/api/club/notifications/${note!.id}/read`, { cookie: nurul });
    expect(res.status).toBe(204);
    expect((await home(nurul)).claim).toBeNull();
  });

  it("happens once: signing in again adds nothing", async () => {
    // past the resend wait for a new code
    t.advance(2 * 60_000);
    const nurul = (await signInByOtp(t, pg.db, NURUL)).cookie;
    expect((await read<Bell>(nurul, "/api/club/notifications")).notifications).toHaveLength(1);
    expect((await home(nurul)).claim).toBeNull();
  });

  it("says nothing to a new Member with no Points to claim, or to one who'd claimed already", async () => {
    const fresh = (await signInByOtp(t, pg.db, fakePhone(9102))).cookie;
    expect((await read<Bell>(fresh, "/api/club/notifications")).notifications).toEqual([]);
    expect((await home(fresh)).claim).toBeNull();
    expect((await home(rajesh)).claim).toBeNull();
  });
});

const customerIdOf = async (phone: string) =>
  (await pg.db.select({ id: s.customer.id }).from(s.customer).where(eq(s.customer.phone, phone)))[0]!.id;

describe("Points held back", () => {
  const frozen = { points: 1050, reason: "refund_request", until: null };

  it("explains Farah's 0 on Home: 1,050 frozen by a Refund Request", async () => {
    const { points } = await home(farah);
    expect(points.spendable).toBe(0);
    expect(points.held).toEqual([frozen]);
  });

  it("shows Points Debt on Home the same as on Rewards", async () => {
    const indebted = await signInByOtp(t, pg.db, fakePhone(9105));
    await pg.db.update(s.customer).set({ pointsBalance: -120 }).where(eq(s.customer.id, indebted.me.customerId!));
    expect((await home(indebted.cookie)).points).toMatchObject({ debt: 120, held: [] });
    expect((await rewards(indebted.cookie)).debt).toBe(120);
    expect((await home(farah)).points.debt).toBe(0);
  });

  it("explains it on Rewards too, where every Reward stays out of reach", async () => {
    const body = await rewards(farah);
    expect(body.spendable).toBe(0);
    expect(body.held).toEqual([frozen]);
    expect(body.rewards.length).toBeGreaterThan(0);
    for (const r of body.rewards) expect(r).toMatchObject({ canGet: false, pointsShort: r.pointsCost });
  });

  it("shows Points held for a payment in progress, until the hold lets go", async () => {
    const customerId = await customerIdOf(RAJESH);
    const [lot] = await pg.db
      .select({ id: s.pointsLot.id })
      .from(s.pointsLot)
      .where(eq(s.pointsLot.customerId, customerId))
      .limit(1);
    const until = new Date(t.now().getTime() + 15 * 60_000);
    const [hold] = await pg.db
      .insert(s.pointsHold)
      .values({ customerId, points: 200, expiresAt: until, status: "held" })
      .returning();
    await pg.db.insert(s.pointsHoldLot).values({ holdId: hold!.id, lotId: lot!.id, points: 200 });
    try {
      const held = [{ points: 200, reason: "payment", until: until.toISOString() }];
      expect((await home(rajesh)).points.held).toEqual(held);
      expect((await rewards(rajesh)).held).toEqual(held);
    } finally {
      await pg.db.update(s.pointsHold).set({ status: "released" }).where(eq(s.pointsHold.id, hold!.id));
    }
    expect((await home(rajesh)).points.held).toEqual([]);
  });
});

describe("who is refused", () => {
  let paths: string[];
  // reads of Rajesh's car and Lim's Quotation, which only they may make
  let theirs: { path: string; owner: () => string }[];

  beforeAll(async () => {
    const myvi = await firstCar(rajesh);
    const { branchId, services } = await options(rajesh, `vehicleId=${myvi.id}`);
    const wash = services.find((sv) => sv.code === "premium_car_wash")!;
    const { requests } = await read<z.infer<typeof ClubQuotationRequestList>>(lim, "/api/club/quotation-requests");
    const quoteId = requests.find((r) => r.quotation?.status === "accepted")!.quotation!.id;
    theirs = [
      { path: `/api/club/vehicles/${myvi.id}`, owner: () => rajesh },
      { path: `/api/club/booking/options?branchId=${branchId}&vehicleId=${myvi.id}`, owner: () => rajesh },
      {
        path: `/api/club/booking/availability?branchId=${branchId}&vehicleId=${myvi.id}&serviceIds=${wash.id}&date=2026-12-14`,
        owner: () => rajesh,
      },
      { path: `/api/club/quotations/${quoteId}`, owner: () => lim },
    ];
    paths = [
      "/api/club/home",
      "/api/club/vehicles",
      "/api/club/rewards",
      "/api/club/branches",
      "/api/club/notifications",
      ...theirs.map((x) => x.path),
    ];
  });

  it("refuses every read without a session", async () => {
    for (const path of paths) expect((await t.get("club", path)).status, path).toBe(401);
  });

  it("refuses a Staff session on the club site, even the Owner's", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const cookie = await signInStaff(t, owner.email!);
    for (const path of paths) expect((await t.get("club", path, { cookie })).status, path).toBe(401);
  });

  it("refuses a club session on the admin and root sites", async () => {
    for (const site of ["admin", "root"] as const) {
      for (const path of paths) expect((await t.get(site, path, { cookie: rajesh })).status, path).toBe(403);
    }
  });

  it("answers another Member's car or Quotation as if it weren't there", async () => {
    for (const { path, owner } of theirs) {
      expect((await t.get("club", path, { cookie: owner() })).status, path).toBe(200);
      expect((await t.get("club", path, { cookie: farah })).status, path).toBe(404);
    }
  });

  it("answers a Branch that doesn't exist with a 404, on options and availability alike", async () => {
    const nowhere = "0190a000-0000-7000-8000-000000000000";
    for (const { path } of theirs.filter((x) => x.path.includes("branchId="))) {
      const elsewhere = path.replace(/branchId=[^&]+/, `branchId=${nowhere}`);
      expect((await t.get("club", elsewhere, { cookie: rajesh })).status, elsewhere).toBe(404);
    }
  });

  it("gives a Staff member who is a Customer too only their own records, and only on their club session", async () => {
    const [branch] = await pg.db.select({ id: s.branch.id }).from(s.branch).where(eq(s.branch.code, "chr"));
    const desk = await makeStaff(pg.db, "front_desk", branch!.id, {
      phone: fakePhone(9103),
      email: "desk9103@example.test",
    });
    const own = await signInByOtp(t, pg.db, desk.phone!);
    const admin = await signInStaff(t, desk.email!);
    for (const path of paths) expect((await t.get("club", path, { cookie: admin })).status, path).toBe(401);
    for (const { path } of theirs) expect((await t.get("club", path, { cookie: own.cookie })).status, path).toBe(404);
    expect((await home(own.cookie)).vehicles).toEqual([]);
  });
});
