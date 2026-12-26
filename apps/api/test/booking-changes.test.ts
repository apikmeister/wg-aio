import { and, eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, inbox, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer, makeVehicle } from "./fixtures.js";

const pg = useDb();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg);

const TODAY = "2026-12-12";
const at = (time: string, day = TODAY) => new Date(`${day}T${time}:00+08:00`).toISOString();
// a few days out, well before the 24-hour cut-off
const LATER = "2026-12-16";

type Service = "wash" | "polish" | "coating";
// price and minutes at Size Class M
const RATE: Record<Service, [number, number]> = { wash: [3000, 30], polish: [31000, 120], coating: [80000, 240] };
const SERVICE = {} as Record<Service, string>;
// the old Booking Terms gave every Deposit back; the current ones keep it inside the cut-off
const TERMS = { refund: uuid(), keep: uuid() };

let companyId: string;
let n = 0;

type Branch = { id: string; bay: Record<"W1" | "G1" | "G2", string> };

async function makeBranch(codes: ("W1" | "G1" | "G2")[] = ["W1", "G1", "G2"]): Promise<Branch> {
  const i = ++n;
  const [branch] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `bc${i}`,
      name: { en: `Branch ${i}` },
      address: { en: "Jalan Test" },
      phone: fakePhone(),
      appointmentRecommended: false,
      doesFilm: false,
    })
    .returning();
  const id = branch!.id;
  await pg.db
    .insert(s.branchHours)
    .values([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ branchId: id, weekday, opensAt: "08:00", closesAt: "18:00" })));
  const bays = await pg.db
    .insert(s.bay)
    .values(
      codes.map((code) => ({
        branchId: id,
        code,
        type: code === "W1" ? ("wash" as const) : ("general" as const),
        active: true,
      })),
    )
    .returning();
  await pg.db.insert(s.branchService).values(Object.values(SERVICE).map((serviceId) => ({ branchId: id, serviceId })));
  return { id, bay: Object.fromEntries(bays.map((b) => [b.code, b.id])) as Branch["bay"] };
}

type Who = { id: string; cookie: string };

async function signedIn(role: Parameters<typeof makeStaff>[1], branchId: string | null, customerId?: string) {
  const over = customerId
    ? { customerId, phone: (await pg.db.select().from(s.customer).where(eq(s.customer.id, customerId)))[0]!.phone }
    : {};
  const row = await makeStaff(pg.db, role, branchId, over);
  return { id: row.id, cookie: await signInStaff(t, row.email!) };
}

async function member() {
  const { cookie, me, phone } = await signInByOtp(t, pg.db);
  const vehicle = await makeVehicle(pg.db, me.customerId!);
  return { cookie, phone, customerId: me.customerId!, vehicleId: vehicle.id };
}
type Member = Awaited<ReturnType<typeof member>>;

const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;

type Detail = {
  id: string;
  status: string;
  source: string;
  start: string;
  readyAt: string;
  termsVersion: number | null;
  deposit: { requiredSen: number; paidSen: number; outcome: string | null; checkoutId: string | null };
  cutoff: { at: string; hours: number; passed: boolean };
  canReschedule: boolean;
  canCancel: boolean;
  canCheckIn?: boolean;
  bay?: { code: string };
  customer?: { id: string; phone: string };
  payments?: { kind: string; channel: string; method: string; amountSen: number }[];
};

// an online Booking, paid for when a Deposit is due
async function clubBooking(m: Member, b: Branch, start: string, service: Service = "polish") {
  const res = await t.post("club", "/api/club/bookings", {
    body: { branchId: b.id, vehicleId: m.vehicleId, serviceIds: [SERVICE[service]], start, acceptTermsVersion: 2 },
    cookie: m.cookie,
  });
  expect(res.status).toBe(201);
  const made = (await res.json()) as { id: string; checkoutId: string | null };
  if (made.checkoutId) {
    const paid = await t.post("club", `/api/club/checkouts/${made.checkoutId}/simulate`, {
      body: { method: "fpx", outcome: "success" },
      cookie: m.cookie,
    });
    expect(paid.status).toBe(200);
  }
  return made.id;
}

const claimOf = async (bookingId: string) =>
  (
    await pg.owner.query<{ bay_id: string; slot: string }>(
      `SELECT bay_id, to_char(lower(time_range) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI') || '-' ||
         to_char(upper(time_range) AT TIME ZONE 'Asia/Kuala_Lumpur', 'HH24:MI') AS slot
       FROM bay_claim WHERE booking_id = $1`,
      [bookingId],
    )
  ).rows;
const auditOf = async (targetId: string) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string | null; reason: string | null; after: unknown }>(
      "SELECT action, actor_login_id, reason, after FROM audit_log WHERE target_id = $1 ORDER BY id",
      [targetId],
    )
  ).rows;
const bookingRow = async (id: string) => (await pg.db.select().from(s.booking).where(eq(s.booking.id, id)))[0]!;
const paymentsOf = (bookingId: string) => pg.db.select().from(s.payment).where(eq(s.payment.bookingId, bookingId));

let owner: Who;
let sales: Who;
let other: Member;

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  companyId = company!.id;
  for (const code of Object.keys(RATE) as Service[]) {
    const [row] = await pg.db
      .insert(s.service)
      .values({
        code,
        name: { en: code, ms: `${code} ms` },
        bayType: code === "wash" ? "wash" : "general",
        pricing: "size_class",
        isAddon: false,
        isWash: code === "wash",
        startsCareReminder: false,
        givesWarranty: false,
        bookableOnline: true,
        sort: ++n,
      })
      .returning();
    SERVICE[code] = row!.id;
    await pg.db
      .insert(s.serviceRate)
      .values({ serviceId: row!.id, sizeClass: "M", priceSen: RATE[code][0], durationMin: RATE[code][1] });
  }
  await pg.db.insert(s.bookingTermsVersion).values([
    {
      id: TERMS.refund,
      version: 1,
      body: { en: "Deposits always come back." },
      cutoffHours: 24,
      depositRule: { refundBeforeCutoff: true, keepInsideCutoff: false, keepOnNoShow: false },
      publishedAt: new Date("2025-06-01T01:00:00Z"),
    },
    {
      id: TERMS.keep,
      version: 2,
      body: { en: "A late cancel keeps the Deposit." },
      cutoffHours: 24,
      depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true },
      publishedAt: new Date("2025-12-01T01:00:00Z"),
    },
  ]);
  owner = await signedIn("owner", null);
  sales = await signedIn("sales", null);
  other = await member();
});

describe("GET /api/club/bookings/{id}", () => {
  it("shows the Customer their own Booking, its Deposit, the cut-off and what a cancel would do", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const res = await t.get("club", `/api/club/bookings/${id}`, { cookie: m.cookie });
    expect(res.status).toBe(200);
    const detail = (await res.json()) as Detail & { lines: { name: { en: string }; priceSen: number }[] };
    expect(detail).toMatchObject({
      id,
      status: "confirmed",
      source: "online",
      start: at("10:00", LATER),
      readyAt: at("12:00", LATER),
      termsVersion: 2,
      deposit: { requiredSen: 10000, paidSen: 10000, outcome: null, checkoutId: null },
      cutoff: { at: at("10:00", "2026-12-15"), hours: 24, passed: false },
      canReschedule: true,
      canCancel: true,
    });
    expect(detail.lines.map((l) => l.name.en)).toEqual(["polish"]);
    const totalSen = detail.lines.reduce((sum, l) => sum + l.priceSen, 0);
    expect(detail).toMatchObject({
      estimate: { totalSen, tierDiscountPct: 0, estimatedTotalSen: totalSen },
      jobStep: null,
    });
    // the discount follows the Customer's Tier
    await pg.db.update(s.customer).set({ tier: "gold" }).where(eq(s.customer.id, m.customerId));
    const gold = (await (await t.get("club", `/api/club/bookings/${id}`, { cookie: m.cookie })).json()) as Detail & {
      estimate: { tierDiscountPct: number; estimatedTotalSen: number };
    };
    expect(gold.estimate.tierDiscountPct).toBeGreaterThan(0);
    expect(gold.estimate.estimatedTotalSen).toBe(totalSen - (totalSen * gold.estimate.tierDiscountPct) / 100);
    expect(detail).not.toHaveProperty("customer");
    expect(detail).not.toHaveProperty("payments");
    expect(detail).not.toHaveProperty("ifCancelled");
  });

  it("says when the cut-off has passed: the Deposit would be kept and only the Branch can change it", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("11:00"));
    const detail = (await (await t.get("club", `/api/club/bookings/${id}`, { cookie: m.cookie })).json()) as Detail;
    expect(detail).toMatchObject({
      cutoff: { passed: true },
      canReschedule: false,
      canCancel: false,
    });
  });

  it("is someone else's Booking or no Booking at all from outside, and refused off the club site", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    expect((await t.get("club", `/api/club/bookings/${id}`, { cookie: other.cookie })).status).toBe(404);
    expect((await t.get("club", `/api/club/bookings/${uuid()}`, { cookie: m.cookie })).status).toBe(404);
    expect((await t.get("club", `/api/club/bookings/${id}`, { cookie: owner.cookie })).status).toBe(401);
    expect((await t.get("admin", `/api/club/bookings/${id}`, { cookie: m.cookie })).status).toBe(403);
    expect((await t.get("club", "/api/club/bookings/not-a-uuid", { cookie: m.cookie })).status).toBe(400);
  });
});

const preview = (site: "club" | "admin", id: string, cookie: string) =>
  t.get(site, `/api/${site}/bookings/${id}/cancel-preview`, { cookie });

describe("GET /api/club/bookings/{id}/cancel-preview", () => {
  it("tells the Customer before they cancel that the Deposit comes back outside the cut-off", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const res = await preview("club", id, m.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      cutoffAt: at("10:00", "2026-12-15"),
      insideCutoff: false,
      canCancel: true,
      depositPaidSen: 10000,
      depositOutcome: "refunded",
      refundSen: 10000,
    });
  });

  it("says a Booking inside the cut-off can't be cancelled here and would keep its Deposit", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("12:00"));
    expect(await (await preview("club", id, m.cookie)).json()).toMatchObject({
      insideCutoff: true,
      canCancel: false,
      depositOutcome: "kept",
      refundSen: 0,
    });
  });

  it("is refused for someone else's Booking, off the club site, and on invalid input", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    expect((await preview("club", id, other.cookie)).status).toBe(404);
    expect((await preview("club", uuid(), m.cookie)).status).toBe(404);
    expect((await t.get("admin", `/api/club/bookings/${id}/cancel-preview`, { cookie: m.cookie })).status).toBe(403);
    expect((await preview("club", id, owner.cookie)).status).toBe(401);
    expect((await preview("club", "not-a-uuid", m.cookie)).status).toBe(400);
  });
});

const reschedule = (site: "club" | "admin", id: string, cookie: string, body: unknown) =>
  t.post(site, `/api/${site}/bookings/${id}/reschedule`, { cookie, body });
const cancel = (site: "club" | "admin", id: string, cookie: string) =>
  t.post(site, `/api/${site}/bookings/${id}/cancel`, { cookie });

describe("POST /api/club/bookings/{id}/reschedule", () => {
  it("claims the new Bay time and frees the old one together, keeping the Deposit and the Booking Terms", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const res = await reschedule("club", id, m.cookie, { start: at("14:00", "2026-12-17") });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "confirmed",
      start: at("14:00", "2026-12-17"),
      readyAt: at("16:00", "2026-12-17"),
      termsVersion: 2,
      deposit: { paidSen: 10000, outcome: null },
    });
    expect(await claimOf(id)).toEqual([{ bay_id: b.bay.G1, slot: "2026-12-17 14:00-16:00" }]);
    expect(await auditOf(id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "booking.reschedule", actor_login_id: expect.any(String) }),
      ]),
    );
    const [msg] = await inbox(pg.db, m.phone);
    expect(msg).toMatchObject({ event: "booking.moved" });
    expect(msg!.body).toContain("17/12/2026 14:00");
    const bell = await pg.db.select().from(s.notification).where(eq(s.notification.customerId, m.customerId));
    expect(bell.map((x) => x.event).sort()).toEqual(["booking.confirmed", "booking.moved"]);
    // the old time is free for someone else
    const freed = await clubBooking(other, b, at("10:00", LATER));
    expect(await claimOf(freed)).toEqual([{ bay_id: b.bay.G1, slot: `${LATER} 10:00-12:00` }]);
  });

  it("can move a Booking onto time that overlaps its own", async () => {
    const b = await makeBranch(["G1"]);
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const starts = await t.get("club", `/api/club/bookings/${id}/availability?date=${LATER}`, { cookie: m.cookie });
    expect(starts.status).toBe(200);
    const offered = ((await starts.json()) as { starts: { start: string }[] }).starts.map((x) => x.start);
    expect(offered).toContain(at("11:00", LATER));
    expect((await reschedule("club", id, m.cookie, { start: at("11:00", LATER) })).status).toBe(200);
    expect(await claimOf(id)).toEqual([{ bay_id: b.bay.G1, slot: `${LATER} 11:00-13:00` }]);
  });

  it("lets only one of two Customers have the last Bay time; the other hears it was just taken", async () => {
    const b = await makeBranch(["G1"]);
    const one = await member();
    const two = await member();
    const first = await clubBooking(one, b, at("08:00", LATER));
    const second = await clubBooking(two, b, at("14:00", LATER));
    const target = { start: at("10:00", "2026-12-18") };
    const results = await Promise.all([
      reschedule("club", first, one.cookie, target),
      reschedule("club", second, two.cookie, target),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const lost = (await results.find((r) => r.status === 409)!.json()) as { type: string; nextStarts: string[] };
    expect(lost.type).toBe("/problems/just-taken");
    expect(lost.nextStarts[0]).toBe(at("12:00", "2026-12-18"));
    const slots = [...(await claimOf(first)), ...(await claimOf(second))].map((c) => c.slot).sort();
    expect(slots).toHaveLength(2);
    expect(slots.filter((x) => x.startsWith("2026-12-18"))).toHaveLength(1);
  });

  it("keeps to the lead time and opening hours, and refuses past the cut-off", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    for (const start of [at("09:00"), at("07:00", LATER), at("17:00", LATER), at("10:10", LATER)]) {
      const res = await reschedule("club", id, m.cookie, { start });
      expect(res.status, start).toBe(422);
      expect(await problemType(res)).toBe("/problems/start-not-offered");
    }
    const soon = await clubBooking(m, b, at("12:00"));
    const late = await reschedule("club", soon, m.cookie, { start: at("10:00", LATER) });
    expect(late.status).toBe(409);
    expect(await problemType(late)).toBe("/problems/past-cutoff");
    expect(await claimOf(soon)).toEqual([{ bay_id: b.bay.G1, slot: `${TODAY} 12:00-14:00` }]);
  });

  it("is refused for someone else's Booking, off the club site, and on invalid input", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const body = { start: at("14:00", LATER) };
    expect((await reschedule("club", id, other.cookie, body)).status).toBe(404);
    const starts = `/api/club/bookings/${id}/availability?date=${LATER}`;
    expect((await t.get("club", starts, { cookie: other.cookie })).status).toBe(404);
    expect((await t.get("admin", starts, { cookie: m.cookie })).status).toBe(403);
    expect((await t.get("club", `/api/club/bookings/${id}/availability?date=soon`, { cookie: m.cookie })).status).toBe(
      400,
    );
    expect((await t.post("admin", `/api/club/bookings/${id}/reschedule`, { cookie: m.cookie, body })).status).toBe(403);
    for (const bad of [{}, { start: "14:00" }, { start: at("14:00", LATER), bayId: b.bay.G2 }]) {
      expect((await reschedule("club", id, m.cookie, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await reschedule("club", uuid(), m.cookie, body)).status).toBe(404);
    expect(await claimOf(id)).toEqual([{ bay_id: b.bay.G1, slot: `${LATER} 10:00-12:00` }]);
  });
});

describe("POST /api/club/bookings/{id}/cancel", () => {
  it("outside the cut-off refunds the Deposit by its original method, frees the Bay time and is audited", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const res = await cancel("club", id, m.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "cancelled",
      deposit: { paidSen: 10000, outcome: "refunded" },
      canCancel: false,
      canReschedule: false,
    });
    expect(await bookingRow(id)).toMatchObject({ status: "cancelled", depositOutcome: "refunded" });
    expect(await claimOf(id)).toEqual([]);
    const payments = await paymentsOf(id);
    const deposit = payments.find((p) => p.kind === "deposit")!;
    expect(payments.find((p) => p.kind === "refund")).toMatchObject({
      channel: "online",
      method: "fpx",
      amountSen: 10000,
      refundsPaymentId: deposit.id,
    });
    expect((await auditOf(id)).map((a) => a.action)).toContain("booking.cancel");
    const refund = payments.find((p) => p.kind === "refund")!;
    expect(await auditOf(refund.id)).toMatchObject([{ action: "payment.refund", reason: "cancelled_terms" }]);
    // a repeat changes nothing
    const again = await cancel("club", id, m.cookie);
    expect(again.status).toBe(409);
    expect(await paymentsOf(id)).toHaveLength(2);
  });

  it("with no Deposit paid has nothing to refund", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER), "wash");
    const res = await cancel("club", id, m.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "cancelled", deposit: { paidSen: 0, outcome: null } });
    expect(await paymentsOf(id)).toEqual([]);
  });

  it("is refused inside the cut-off, so the Customer contacts the Branch", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("12:00"));
    const res = await cancel("club", id, m.cookie);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/past-cutoff");
    expect(await bookingRow(id)).toMatchObject({ status: "confirmed", depositOutcome: null });
  });

  it("drops a Tentative hold and closes its checkout", async () => {
    const b = await makeBranch();
    const m = await member();
    const res = await t.post("club", "/api/club/bookings", {
      body: {
        branchId: b.id,
        vehicleId: m.vehicleId,
        serviceIds: [SERVICE.polish],
        start: at("10:00", LATER),
        acceptTermsVersion: 2,
      },
      cookie: m.cookie,
    });
    const held = (await res.json()) as { id: string; checkoutId: string };
    expect((await cancel("club", held.id, m.cookie)).status).toBe(200);
    expect(await claimOf(held.id)).toEqual([]);
    const [checkout] = await pg.db.select().from(s.onlineCheckout).where(eq(s.onlineCheckout.id, held.checkoutId));
    expect(checkout?.status).toBe("expired");
    const paid = await t.post("club", `/api/club/checkouts/${held.checkoutId}/simulate`, {
      body: { method: "fpx", outcome: "success" },
      cookie: m.cookie,
    });
    expect(paid.status).toBe(409);
  });

  it("is refused for someone else's Booking and off the club site", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    expect((await cancel("club", id, other.cookie)).status).toBe(404);
    expect((await t.post("admin", `/api/club/bookings/${id}/cancel`, { cookie: m.cookie })).status).toBe(403);
    expect((await cancel("club", "not-a-uuid", m.cookie)).status).toBe(400);
    expect((await bookingRow(id)).status).toBe("confirmed");
  });
});

const staffBook = (cookie: string, body: Record<string, unknown>) =>
  t.post("admin", "/api/admin/bookings", { cookie, body });

async function customerAndCar() {
  const customer = await makeCustomer(pg.db);
  const vehicle = await makeVehicle(pg.db, customer.id);
  return { customer, vehicle };
}

type StaffBooking = {
  id: string;
  code: string;
  status: string;
  source: string;
  customerId: string;
  depositSen: number;
  estimatedTotalSen: number;
  checkoutId: string | null;
  holdExpiresAt: string | null;
  termsVersion: number | null;
  bay: { code: string };
};

describe("POST /api/admin/bookings", () => {
  it("books for a Customer with the Deposit as a link to pay online, priced on the server and held meanwhile", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer, vehicle } = await customerAndCar();
    const res = await staffBook(desk.cookie, {
      branchId: b.id,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.polish],
      start: at("10:00", LATER),
      deposit: { via: "link" },
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as StaffBooking;
    expect(made).toMatchObject({
      status: "tentative",
      source: "staff",
      customerId: customer.id,
      estimatedTotalSen: 31000,
      depositSen: 10000,
      holdExpiresAt: at("08:15"),
      termsVersion: null,
      bay: { code: "G1" },
    });
    const [msg] = await inbox(pg.db, customer.phone);
    expect(msg).toMatchObject({ channel: "whatsapp", event: "booking.deposit_link" });
    expect(msg!.body).toContain(`https://club.wg.test/pay/${made.checkoutId}`);
    expect(msg!.body).toContain("RM100.00");
    expect(await bookingRow(made.id)).toMatchObject({
      source: "staff",
      createdByLoginId: desk.id,
      termsVersionId: null,
    });
    expect(await auditOf(made.id)).toMatchObject([{ action: "booking.create", actor_login_id: desk.id }]);
  });

  it("takes the Deposit at the counter, confirming the Booking at once", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer, vehicle } = await customerAndCar();
    const res = await staffBook(desk.cookie, {
      branchId: b.id,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.polish],
      start: at("10:00", LATER),
      deposit: { via: "counter", method: "debit_card" },
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as StaffBooking;
    expect(made).toMatchObject({ status: "confirmed", checkoutId: null, holdExpiresAt: null, depositSen: 10000 });
    const [paid] = await paymentsOf(made.id);
    expect(paid).toMatchObject({
      kind: "deposit",
      channel: "counter",
      method: "debit_card",
      amountSen: 10000,
      recordedByLoginId: desk.id,
      branchId: b.id,
    });
    expect((await auditOf(paid!.id)).map((a) => a.action)).toEqual(["payment.create"]);
    const [msg] = await inbox(pg.db, customer.phone);
    expect(msg).toMatchObject({ event: "booking.confirmed" });

    // and a cancel outside the cut-off refunds it to the same card
    const off = await cancel("admin", made.id, desk.cookie);
    expect(off.status).toBe(200);
    const refund = (await paymentsOf(made.id)).find((p) => p.kind === "refund");
    expect(refund).toMatchObject({ channel: "counter", method: "debit_card", recordedByLoginId: desk.id });
  });

  it("confirms a Booking with no Deposit due at once", async () => {
    const b = await makeBranch();
    const { vehicle } = await customerAndCar();
    const res = await staffBook(owner.cookie, {
      branchId: b.id,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.wash],
      start: at("10:00", LATER),
      deposit: { via: "counter", method: "credit_card" },
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as StaffBooking;
    expect(made).toMatchObject({ status: "confirmed", depositSen: 0, bay: { code: "W1" } });
    expect(await paymentsOf(made.id)).toEqual([]);
  });

  it("records no Booking Terms until the Customer accepts them at check-in", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer, vehicle } = await customerAndCar();
    const made = (await (
      await staffBook(desk.cookie, {
        branchId: b.id,
        vehicleId: vehicle.id,
        serviceIds: [SERVICE.wash],
        start: at("10:00"),
      })
    ).json()) as StaffBooking;
    expect((await bookingRow(made.id)).termsVersionId).toBeNull();
    const accepted = () => pg.db.select().from(s.termsAcceptance).where(eq(s.termsAcceptance.customerId, customer.id));
    expect(await accepted()).toEqual([]);

    const checkIn = (body: Record<string, unknown>) =>
      t.post("admin", `/api/admin/bookings/${made.id}/check-in`, { cookie: desk.cookie, body });
    const refused = await checkIn({ mileageKm: 42000 });
    expect(refused.status).toBe(422);
    expect(await problemType(refused)).toBe("/problems/terms-not-accepted");
    expect((await checkIn({ mileageKm: 42000, termsAcceptedVersion: 2 })).status).toBe(201);
    expect(await accepted()).toMatchObject([
      { termsVersionId: TERMS.keep, channel: "at_checkin", recordedByLoginId: desk.id },
    ]);
    expect((await bookingRow(made.id)).termsVersionId).toBe(TERMS.keep);
  });

  it("lets only one of two staff Bookings have the last Bay time", async () => {
    const b = await makeBranch(["G1"]);
    const desk = await signedIn("front_desk", b.id);
    const cars = await Promise.all([customerAndCar(), customerAndCar()]);
    const results = await Promise.all(
      cars.map(({ vehicle }) =>
        staffBook(desk.cookie, {
          branchId: b.id,
          vehicleId: vehicle.id,
          serviceIds: [SERVICE.polish],
          start: at("10:00", LATER),
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const lost = (await results.find((r) => r.status === 409)!.json()) as { type: string; nextStarts: string[] };
    expect(lost.type).toBe("/problems/just-taken");
    expect(lost.nextStarts[0]).toBe(at("12:00", LATER));
  });

  it("refuses a Service the Branch doesn't offer, a start it doesn't, and a Vehicle with no owner", async () => {
    const b = await makeBranch();
    const { vehicle } = await customerAndCar();
    const base = { branchId: b.id, vehicleId: vehicle.id, serviceIds: [SERVICE.polish], start: at("10:00", LATER) };
    const notOffered = await staffBook(owner.cookie, { ...base, serviceIds: [uuid()] });
    expect(notOffered.status).toBe(422);
    expect(await problemType(notOffered)).toBe("/problems/service-not-offered");
    for (const start of [at("09:00"), at("07:00", LATER), at("10:15", LATER)]) {
      const res = await staffBook(owner.cookie, { ...base, start });
      expect(res.status, start).toBe(422);
      expect(await problemType(res)).toBe("/problems/start-not-offered");
    }
    const [stock] = await pg.db.insert(s.vehicle).values({ sizeClass: "M", isStock: true }).returning();
    expect((await staffBook(owner.cookie, { ...base, vehicleId: stock!.id })).status).toBe(404);
    expect((await staffBook(owner.cookie, { ...base, vehicleId: uuid() })).status).toBe(404);
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const elsewhere = await makeBranch();
    const { customer, vehicle } = await customerAndCar();
    const body = { branchId: b.id, vehicleId: vehicle.id, serviceIds: [SERVICE.wash], start: at("10:00", LATER) };
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", elsewhere.id),
      await signedIn("branch_manager", elsewhere.id),
      await signedIn("front_desk", b.id, customer.id),
    ]) {
      expect((await staffBook(who.cookie, body)).status).toBe(403);
    }
    // not even the Owner books for their own Customer
    const mine = await customerAndCar();
    const ownerOfMine = await signedIn("owner", null, mine.customer.id);
    expect((await staffBook(ownerOfMine.cookie, { ...body, vehicleId: mine.vehicle.id })).status).toBe(403);
    expect((await t.post("club", "/api/admin/bookings", { cookie: owner.cookie, body })).status).toBe(403);
    expect((await t.post("admin", "/api/admin/bookings", { cookie: other.cookie, body })).status).toBe(401);
    const made = await pg.db.select().from(s.booking).where(eq(s.booking.vehicleId, vehicle.id));
    expect(made).toEqual([]);
  });

  it("rejects invalid input against the contract, prices included", async () => {
    const b = await makeBranch();
    const { vehicle } = await customerAndCar();
    const base = { branchId: b.id, vehicleId: vehicle.id, serviceIds: [SERVICE.wash], start: at("10:00", LATER) };
    for (const body of [
      {},
      { ...base, priceSen: 1 },
      { ...base, serviceIds: [] },
      { ...base, serviceIds: [SERVICE.wash, SERVICE.wash] },
      { ...base, start: "10:00" },
      { ...base, deposit: { via: "cash" } },
      { ...base, deposit: { via: "counter", method: "fpx" } },
      { ...base, deposit: { via: "counter" } },
      { ...base, acceptTermsVersion: 2 },
    ]) {
      expect((await staffBook(owner.cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("staff booking options and availability", () => {
  it("offer the online menu at the Customer's Tier and the free starts", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { vehicle } = await customerAndCar();
    const options = await t.get("admin", `/api/admin/booking/options?branchId=${b.id}&vehicleId=${vehicle.id}`, {
      cookie: desk.cookie,
    });
    expect(options.status).toBe(200);
    expect(((await options.json()) as { services: { id: string }[] }).services.map((x) => x.id)).toEqual(
      Object.values(SERVICE),
    );
    const query = `branchId=${b.id}&vehicleId=${vehicle.id}&serviceIds=${SERVICE.polish}&date=${TODAY}`;
    const res = await t.get("admin", `/api/admin/booking/availability?${query}`, { cookie: desk.cookie });
    expect(res.status).toBe(200);
    const day = (await res.json()) as { starts: { start: string }[]; depositSen: number };
    expect(day.starts[0]!.start).toBe(at("10:00"));
    expect(day.depositSen).toBe(10000);
  });

  it("are refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const elsewhere = await makeBranch();
    const { customer, vehicle } = await customerAndCar();
    const options = `/api/admin/booking/options?branchId=${b.id}&vehicleId=${vehicle.id}`;
    const availability = `/api/admin/booking/availability?branchId=${b.id}&vehicleId=${vehicle.id}&serviceIds=${SERVICE.wash}&date=${LATER}`;
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", elsewhere.id),
      await signedIn("front_desk", b.id, customer.id),
    ]) {
      expect((await t.get("admin", options, { cookie: who.cookie })).status).toBe(403);
      expect((await t.get("admin", availability, { cookie: who.cookie })).status).toBe(403);
    }
    expect((await t.get("club", options, { cookie: owner.cookie })).status).toBe(403);
    expect((await t.get("admin", `/api/admin/booking/options?branchId=${b.id}`, { cookie: owner.cookie })).status).toBe(
      400,
    );
    expect(
      (
        await t.get("admin", `/api/admin/booking/options?branchId=${b.id}&vehicleId=${uuid()}`, {
          cookie: owner.cookie,
        })
      ).status,
    ).toBe(404);
  });
});

describe("staff reschedules, cancels and reads Bookings", () => {
  it("moves a Booking even inside the cut-off", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const m = await member();
    const id = await clubBooking(m, b, at("12:00"));
    const res = await reschedule("admin", id, desk.cookie, { start: at("14:00") });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ start: at("14:00"), bay: { code: "G1" }, termsVersion: 2 });
    expect(await claimOf(id)).toEqual([{ bay_id: b.bay.G1, slot: `${TODAY} 14:00-16:00` }]);
    expect(await auditOf(id)).toEqual(
      expect.arrayContaining([expect.objectContaining({ action: "booking.reschedule", actor_login_id: desk.id })]),
    );
  });

  it("keeps the Deposit on a cancel inside the cut-off, as the Booking's Terms say", async () => {
    const b = await makeBranch();
    const manager = await signedIn("branch_manager", b.id);
    const m = await member();
    const id = await clubBooking(m, b, at("12:00"));
    expect(await (await preview("admin", id, manager.cookie)).json()).toMatchObject({
      insideCutoff: true,
      canCancel: true,
      depositOutcome: "kept",
      refundSen: 0,
    });
    const res = await cancel("admin", id, manager.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "cancelled", deposit: { outcome: "kept", paidSen: 10000 } });
    expect((await paymentsOf(id)).map((p) => p.kind)).toEqual(["deposit"]);
    expect(await claimOf(id)).toEqual([]);
    expect((await auditOf(id)).at(-1)).toMatchObject({
      action: "booking.cancel",
      actor_login_id: manager.id,
      after: { status: "cancelled", depositOutcome: "kept" },
    });
  });

  it("refunds inside the cut-off when the Booking was made under Terms that say so", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("12:00"));
    await pg.db.update(s.booking).set({ termsVersionId: TERMS.refund }).where(eq(s.booking.id, id));
    const res = await cancel("admin", id, owner.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deposit: { outcome: "refunded" } });
    const refunds = await pg.db
      .select()
      .from(s.payment)
      .where(and(eq(s.payment.bookingId, id), eq(s.payment.kind, "refund")));
    expect(refunds).toMatchObject([{ amountSen: 10000, method: "fpx", channel: "online" }]);
  });

  it("shows the Branch's Booking with the Customer's phone, the Bay and the payments", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    const res = await t.get("admin", `/api/admin/bookings/${id}`, { cookie: desk.cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id,
      bay: { code: "G1" },
      customer: { id: m.customerId, phone: m.phone },
      payments: [{ kind: "deposit", channel: "online", method: "fpx", amountSen: 10000 }],
      canReschedule: true,
      canCancel: true,
    });
    const starts = await t.get("admin", `/api/admin/bookings/${id}/availability?date=${TODAY}`, {
      cookie: desk.cookie,
    });
    expect(starts.status).toBe(200);
    expect(((await starts.json()) as { starts: { start: string }[] }).starts[0]!.start).toBe(at("10:00"));
  });

  it("says a confirmed Booking due today can be checked in, and nothing else", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const m = await member();
    const today = await clubBooking(m, b, at("12:00"));
    const later = await clubBooking(m, b, at("10:00", LATER));
    const canCheckIn = async (id: string, cookie = desk.cookie) => {
      const res = await t.get("admin", `/api/admin/bookings/${id}`, { cookie });
      expect(res.status).toBe(200);
      return ((await res.json()) as Detail).canCheckIn;
    };
    expect(await canCheckIn(today)).toBe(true);
    expect(await canCheckIn(today, owner.cookie)).toBe(true);
    expect(await canCheckIn(later)).toBe(false);

    await pg.owner.query("UPDATE booking SET status = 'no_show' WHERE id = $1", [today]);
    expect(await canCheckIn(today)).toBe(false);
    await pg.owner.query("UPDATE booking SET status = 'tentative', hold_expires_at = $2 WHERE id = $1", [
      today,
      at("09:00"),
    ]);
    expect(await canCheckIn(today)).toBe(false);
  });

  it("never offers check-in on the Member App's own Booking detail", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("12:00"));
    const res = await t.get("club", `/api/club/bookings/${id}`, { cookie: m.cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("canCheckIn");
  });

  it("are refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const elsewhere = await makeBranch();
    const { customer, vehicle } = await customerAndCar();
    const made = await staffBook(owner.cookie, {
      branchId: b.id,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.polish],
      start: at("10:00", LATER),
      deposit: { via: "counter", method: "duitnow_qr" },
    });
    const { id } = (await made.json()) as StaffBooking;
    const body = { start: at("14:00", LATER) };
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", elsewhere.id),
      await signedIn("branch_manager", elsewhere.id),
      await signedIn("front_desk", b.id, customer.id),
    ]) {
      expect((await t.get("admin", `/api/admin/bookings/${id}`, { cookie: who.cookie })).status).toBe(403);
      expect(
        (await t.get("admin", `/api/admin/bookings/${id}/availability?date=${LATER}`, { cookie: who.cookie })).status,
      ).toBe(403);
      expect((await reschedule("admin", id, who.cookie, body)).status).toBe(403);
      expect((await preview("admin", id, who.cookie)).status).toBe(403);
      expect((await cancel("admin", id, who.cookie)).status).toBe(403);
    }
    expect((await t.get("club", `/api/admin/bookings/${id}`, { cookie: owner.cookie })).status).toBe(403);
    expect((await t.post("club", `/api/admin/bookings/${id}/cancel`, { cookie: owner.cookie })).status).toBe(403);
    expect((await preview("club", id, owner.cookie)).status).toBe(401);
    expect((await t.get("club", `/api/admin/bookings/${id}/cancel-preview`, { cookie: owner.cookie })).status).toBe(
      403,
    );
    expect((await cancel("admin", id, other.cookie)).status).toBe(401);
    expect((await bookingRow(id)).status).toBe("confirmed");
    expect(await claimOf(id)).toEqual([{ bay_id: b.bay.G1, slot: `${LATER} 10:00-12:00` }]);
  });

  it("rejects invalid input against the contract", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    for (const body of [{}, { start: "tomorrow" }, { start: at("14:00", LATER), extra: 1 }]) {
      expect((await reschedule("admin", id, owner.cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(
      (await t.get("admin", `/api/admin/bookings/${id}/availability?date=12-12`, { cookie: owner.cookie })).status,
    ).toBe(400);
    expect((await t.get("admin", "/api/admin/bookings/not-a-uuid", { cookie: owner.cookie })).status).toBe(400);
    expect((await t.get("admin", `/api/admin/bookings/${uuid()}`, { cookie: owner.cookie })).status).toBe(404);
    expect((await cancel("admin", uuid(), owner.cookie)).status).toBe(404);
    expect((await preview("admin", uuid(), owner.cookie)).status).toBe(404);
    expect((await preview("admin", "not-a-uuid", owner.cookie)).status).toBe(400);
  });

  it("only changes a Booking still waiting for its visit", async () => {
    const b = await makeBranch();
    const m = await member();
    const id = await clubBooking(m, b, at("10:00", LATER));
    await pg.owner.query("UPDATE booking SET status = 'no_show' WHERE id = $1", [id]);
    for (const res of [
      await cancel("admin", id, owner.cookie),
      await reschedule("admin", id, owner.cookie, { start: at("14:00", LATER) }),
    ]) {
      expect(res.status).toBe(409);
      expect(await problemType(res)).toBe("/problems/booking-not-confirmed");
    }
  });
});

describe("POST /api/admin/booking/customer-lookup", () => {
  const find = (cookie: string, branchId: string, phone: string, site: "admin" | "club" = "admin") =>
    t.post(site, "/api/admin/booking/customer-lookup", { cookie, body: { branchId, phone } });

  it("finds the Customer by phone, with the Vehicles they own to book for", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer, vehicle } = await customerAndCar();
    const second = await makeVehicle(pg.db, customer.id, { plate: null, make: "Honda", model: "HR-V", sizeClass: "L" });
    const someoneElse = await customerAndCar();

    const res = await find(desk.cookie, b.id, customer.phone);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { customer: unknown; vehicles: { id: string }[] };
    expect(body.customer).toEqual({ id: customer.id, name: customer.name, phone: customer.phone });
    expect(body.vehicles.map((v) => v.id).sort()).toEqual([vehicle.id, second.id].sort());
    expect(body.vehicles).toContainEqual({ id: second.id, plate: null, make: "Honda", model: "HR-V", sizeClass: "L" });
    expect(body.vehicles.map((v) => v.id)).not.toContain(someoneElse.vehicle.id);
  });

  it("records who looked up which Customer, without the phone", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer } = await customerAndCar();
    await find(desk.cookie, b.id, customer.phone);
    await find(desk.cookie, b.id, customer.phone);
    const looked = (await auditOf(customer.id)).filter((a) => a.action === "customer.view");
    expect(looked).toHaveLength(2);
    expect(looked[0]).toMatchObject({ actor_login_id: desk.id, after: { via: "staff_booking" } });
    expect(JSON.stringify(looked)).not.toContain(customer.phone);
  });

  it("says no one has a phone it doesn't know", async () => {
    const b = await makeBranch();
    const res = await find(owner.cookie, b.id, fakePhone());
    expect(res.status).toBe(404);
    expect(await problemType(res)).toBe("/problems/not-found");
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const elsewhere = await makeBranch();
    const { customer } = await customerAndCar();
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", elsewhere.id),
      await signedIn("branch_manager", elsewhere.id),
      await signedIn("front_desk", b.id, customer.id),
    ]) {
      expect((await find(who.cookie, b.id, customer.phone)).status).toBe(403);
    }
    const mine = await customerAndCar();
    const ownerOfMine = await signedIn("owner", null, mine.customer.id);
    expect((await find(ownerOfMine.cookie, b.id, mine.customer.phone)).status).toBe(403);
    expect((await find(owner.cookie, b.id, customer.phone, "club")).status).toBe(403);
    expect((await find(other.cookie, b.id, customer.phone)).status).toBe(401);
    expect((await auditOf(customer.id)).filter((a) => a.action === "customer.view")).toEqual([]);
  });

  it("rejects invalid input against the contract, and the old query form", async () => {
    const b = await makeBranch();
    for (const body of [
      { branchId: b.id },
      { phone: "+601100001001" },
      { branchId: b.id, phone: "0110000100" },
      { branchId: "chr", phone: "+601100001001" },
      { branchId: b.id, phone: "+601100001001", name: "x" },
    ]) {
      const res = await t.post("admin", "/api/admin/booking/customer-lookup", { cookie: owner.cookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const old = await t.get("admin", `/api/admin/booking/customer?branchId=${b.id}&phone=%2B601100001001`, {
      cookie: owner.cookie,
    });
    expect(old.status).toBe(404);
  });
});

describe("POST /api/admin/bookings for a new Customer", () => {
  const plate = () => `NC ${++n}`;
  const newCustomer = (over: Record<string, unknown> = {}) => ({
    phone: fakePhone(),
    name: "Nur Test",
    messageLanguage: "ms",
    vehicle: { plate: plate(), make: "Perodua", model: "Myvi", sizeClass: "M" },
    ...over,
  });
  const customerWith = async (phone: string) => pg.db.select().from(s.customer).where(eq(s.customer.phone, phone));
  const vehiclesWith = async (plateText: string) =>
    pg.db
      .select()
      .from(s.vehicle)
      .where(eq(s.vehicle.plateNormalised, plateText.toUpperCase().replace(/[^A-Z0-9]/g, "")));

  it("creates the Customer, their Vehicle and the Booking together, audited", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const i = ++n;
    const nc = newCustomer({ vehicle: { plate: ` nc  ${i}x `, make: "Perodua", model: "Myvi", sizeClass: "M" } });
    const res = await staffBook(desk.cookie, {
      branchId: b.id,
      newCustomer: nc,
      serviceIds: [SERVICE.polish],
      start: at("10:00", LATER),
      deposit: { via: "link" },
    });
    expect(res.status).toBe(201);
    const made = (await res.json()) as StaffBooking & { vehicleId: string };
    expect(made).toMatchObject({
      status: "tentative",
      source: "staff",
      estimatedTotalSen: 31000,
      depositSen: 10000,
      termsVersion: null,
    });

    const [created] = await customerWith(nc.phone);
    expect(created).toMatchObject({ id: made.customerId, name: "Nur Test", messageLanguage: "ms", tier: "silver" });
    const [car] = await pg.db.select().from(s.vehicle).where(eq(s.vehicle.id, made.vehicleId));
    expect(car).toMatchObject({
      ownerCustomerId: made.customerId,
      plate: `NC ${i}X`,
      make: "Perodua",
      model: "Myvi",
      sizeClass: "M",
      isStock: false,
    });
    expect(await bookingRow(made.id)).toMatchObject({ customerId: made.customerId, vehicleId: made.vehicleId });

    expect(await auditOf(made.customerId)).toMatchObject([
      { action: "customer.create", actor_login_id: desk.id, after: { via: "staff_booking", messageLanguage: "ms" } },
    ]);
    expect(await auditOf(made.vehicleId)).toMatchObject([{ action: "vehicle.add", actor_login_id: desk.id }]);
    expect(await auditOf(made.id)).toMatchObject([{ action: "booking.create", actor_login_id: desk.id }]);
    const [msg] = await inbox(pg.db, nc.phone);
    expect(msg).toMatchObject({ event: "booking.deposit_link" });
  });

  it("refuses a phone that's already a Customer's, and creates nothing", async () => {
    const b = await makeBranch();
    const { customer } = await customerAndCar();
    const nc = newCustomer({ phone: customer.phone });
    const res = await staffBook(owner.cookie, {
      branchId: b.id,
      newCustomer: nc,
      serviceIds: [SERVICE.wash],
      start: at("10:00", LATER),
    });
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/customer-exists");
    expect(await customerWith(customer.phone)).toHaveLength(1);
    expect(await vehiclesWith(nc.vehicle.plate)).toEqual([]);
  });

  it("refuses a plate in someone else's Garage, or Stock, as adding a Vehicle does", async () => {
    const b = await makeBranch();
    const { customer } = await customerAndCar();
    const taken = plate();
    await makeVehicle(pg.db, customer.id, { plate: taken });
    const theirs = newCustomer({
      vehicle: { plate: taken.replace(" ", "-").toLowerCase(), make: "Proton", model: "X50", sizeClass: "M" },
    });
    const body = { branchId: b.id, serviceIds: [SERVICE.wash], start: at("10:00", LATER) };
    const res = await staffBook(owner.cookie, { ...body, newCustomer: theirs });
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/plate-taken");

    const stock = plate();
    await pg.db.insert(s.vehicle).values({ plate: stock, sizeClass: "M", isStock: true });
    const showroom = newCustomer({ vehicle: { plate: stock, make: "Proton", model: "X50", sizeClass: "M" } });
    const refused = await staffBook(owner.cookie, { ...body, newCustomer: showroom });
    expect(refused.status).toBe(422);
    expect(await problemType(refused)).toBe("/problems/vehicle-not-addable");

    expect(await customerWith(theirs.phone)).toEqual([]);
    expect(await customerWith(showroom.phone)).toEqual([]);
    expect(await vehiclesWith(taken)).toHaveLength(1);
  });

  it("leaves no Customer behind when the time was just taken", async () => {
    const b = await makeBranch(["G1"]);
    const desk = await signedIn("front_desk", b.id);
    const { vehicle } = await customerAndCar();
    const first = await staffBook(desk.cookie, {
      branchId: b.id,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.polish],
      start: at("10:00", LATER),
    });
    expect(first.status).toBe(201);
    const nc = newCustomer();
    // offered a moment ago, gone by the time staff pressed Book
    const body = { branchId: b.id, newCustomer: nc, serviceIds: [SERVICE.polish], start: at("10:00", LATER) };
    const lost = await staffBook(desk.cookie, body);
    expect(lost.status).toBe(409);
    expect(await problemType(lost)).toBe("/problems/just-taken");
    expect(await customerWith(nc.phone)).toEqual([]);
    expect(await vehiclesWith(nc.vehicle.plate)).toEqual([]);

    const again = await staffBook(desk.cookie, { ...body, start: at("12:00", LATER) });
    expect(again.status).toBe(201);
    expect(await customerWith(nc.phone)).toHaveLength(1);
  });

  it("is refused to a Detailer, Sales, another Branch and other sites, creating nothing", async () => {
    const b = await makeBranch();
    const elsewhere = await makeBranch();
    const nc = newCustomer();
    const body = { branchId: b.id, newCustomer: nc, serviceIds: [SERVICE.wash], start: at("10:00", LATER) };
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", elsewhere.id),
      await signedIn("branch_manager", elsewhere.id),
    ]) {
      expect((await staffBook(who.cookie, body)).status).toBe(403);
    }
    expect((await t.post("club", "/api/admin/bookings", { cookie: owner.cookie, body })).status).toBe(403);
    expect((await t.post("admin", "/api/admin/bookings", { cookie: other.cookie, body })).status).toBe(401);
    expect(await customerWith(nc.phone)).toEqual([]);
  });

  it("rejects invalid input against the contract", async () => {
    const b = await makeBranch();
    const { vehicle } = await customerAndCar();
    const base = { branchId: b.id, serviceIds: [SERVICE.wash], start: at("10:00", LATER) };
    const car = { plate: "NC 1", make: "Perodua", model: "Myvi", sizeClass: "M" };
    for (const body of [
      base,
      { ...base, vehicleId: vehicle.id, newCustomer: newCustomer() },
      { ...base, newCustomer: newCustomer({ name: "" }) },
      { ...base, newCustomer: newCustomer({ phone: "0110000100" }) },
      { ...base, newCustomer: newCustomer({ messageLanguage: "fr" }) },
      { ...base, newCustomer: newCustomer({ vehicle: { ...car, plate: "AB#1" } }) },
      { ...base, newCustomer: newCustomer({ vehicle: { ...car, model: undefined } }) },
      { ...base, newCustomer: newCustomer({ vehicle: { ...car, sizeClass: "XXL" } }) },
      { ...base, newCustomer: { ...newCustomer(), tier: "black" } },
    ]) {
      expect((await staffBook(owner.cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("staff booking options and availability for a new Customer", () => {
  it("price by the Size Class at the Tier a new Customer starts on", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const options = await t.get("admin", `/api/admin/booking/options?branchId=${b.id}&sizeClass=M`, {
      cookie: desk.cookie,
    });
    expect(options.status).toBe(200);
    expect(await options.json()).toMatchObject({
      vehicleId: null,
      sizeClass: "M",
      tierDiscountPct: 0,
      terms: { version: 2, acceptedAt: null },
    });
    const query = `branchId=${b.id}&sizeClass=M&serviceIds=${SERVICE.polish}&date=${TODAY}`;
    const res = await t.get("admin", `/api/admin/booking/availability?${query}`, { cookie: desk.cookie });
    expect(res.status).toBe(200);
    const day = (await res.json()) as { starts: { start: string }[]; depositSen: number };
    expect(day.starts[0]!.start).toBe(at("10:00"));
    expect(day.depositSen).toBe(10000);
  });

  it("need a Vehicle or a Size Class, not both, and are refused to Sales", async () => {
    const b = await makeBranch();
    const { vehicle } = await customerAndCar();
    for (const query of [`branchId=${b.id}&vehicleId=${vehicle.id}&sizeClass=M`, `branchId=${b.id}&sizeClass=XXL`]) {
      expect((await t.get("admin", `/api/admin/booking/options?${query}`, { cookie: owner.cookie })).status).toBe(400);
    }
    expect(
      (await t.get("admin", `/api/admin/booking/options?branchId=${b.id}&sizeClass=M`, { cookie: sales.cookie }))
        .status,
    ).toBe(403);
  });
});

describe("POST /api/admin/bookings/{id}/deposit", () => {
  const takeDeposit = (cookie: string, id: string, body: Record<string, unknown>, site: "admin" | "club" = "admin") =>
    t.post(site, `/api/admin/bookings/${id}/deposit`, { cookie, body });

  async function held(b: Branch, cookie: string) {
    const { customer, vehicle } = await customerAndCar();
    const res = await staffBook(cookie, {
      branchId: b.id,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.polish],
      start: at("10:00", LATER),
      deposit: { via: "link" },
    });
    expect(res.status).toBe(201);
    return { customer, made: (await res.json()) as StaffBooking };
  }

  it("sends the payment link again while the time is held", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer, made } = await held(b, desk.cookie);
    const res = await takeDeposit(desk.cookie, made.id, { via: "link" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "tentative",
      deposit: { requiredSen: 10000, paidSen: 0, checkoutId: made.checkoutId },
    });
    const sent = await inbox(pg.db, customer.phone);
    expect(sent.map((m) => m.event)).toEqual(["booking.deposit_link", "booking.deposit_link"]);
    expect(sent[0]!.body).toContain(`https://club.wg.test/pay/${made.checkoutId}`);
    expect((await auditOf(made.id)).map((a) => a.action)).toEqual(["booking.create", "booking.deposit_link_sent"]);
  });

  it("takes the Deposit at the counter, confirming the Booking and closing the link", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const { customer, made } = await held(b, desk.cookie);
    const res = await takeDeposit(desk.cookie, made.id, { via: "counter", method: "duitnow_qr" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "confirmed",
      holdExpiresAt: null,
      deposit: { requiredSen: 10000, paidSen: 10000, checkoutId: null },
      payments: [{ kind: "deposit", channel: "counter", method: "duitnow_qr", amountSen: 10000 }],
    });
    const [paid] = await paymentsOf(made.id);
    expect(paid).toMatchObject({ recordedByLoginId: desk.id, branchId: b.id, sourceKey: `counter-deposit:${made.id}` });
    expect((await auditOf(paid!.id)).map((a) => a.action)).toEqual(["payment.create"]);
    expect((await auditOf(made.id)).map((a) => a.action)).toEqual(["booking.create", "booking.confirm"]);
    const [checkout] = await pg.db.select().from(s.onlineCheckout).where(eq(s.onlineCheckout.id, made.checkoutId!));
    expect(checkout?.status).toBe("expired");
    const [msg] = await inbox(pg.db, customer.phone);
    expect(msg).toMatchObject({ event: "booking.confirmed" });

    // a second take finds nothing held
    const again = await takeDeposit(desk.cookie, made.id, { via: "counter", method: "debit_card" });
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/booking-not-held");
    expect(await paymentsOf(made.id)).toHaveLength(1);
  });

  it("refuses a Booking that isn't held any more", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const m = await member();
    const confirmed = await clubBooking(m, b, at("10:00", LATER));
    const { made } = await held(b, desk.cookie);
    await pg.owner.query("UPDATE booking SET hold_expires_at = $2 WHERE id = $1", [made.id, at("07:59")]);
    for (const id of [confirmed, made.id]) {
      for (const body of [{ via: "link" }, { via: "counter", method: "credit_card" }]) {
        const res = await takeDeposit(desk.cookie, id, body);
        expect(res.status, JSON.stringify(body)).toBe(409);
        expect(await problemType(res)).toBe("/problems/booking-not-held");
      }
    }
    expect(await paymentsOf(made.id)).toEqual([]);
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const elsewhere = await makeBranch();
    const { customer, made } = await held(b, owner.cookie);
    const counter = { via: "counter", method: "debit_card" };
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", elsewhere.id),
      await signedIn("front_desk", b.id, customer.id),
    ]) {
      expect((await takeDeposit(who.cookie, made.id, counter)).status).toBe(403);
    }
    expect((await takeDeposit(owner.cookie, made.id, counter, "club")).status).toBe(403);
    expect((await takeDeposit(other.cookie, made.id, counter)).status).toBe(401);
    expect((await takeDeposit(owner.cookie, uuid(), counter)).status).toBe(404);
    expect((await takeDeposit(owner.cookie, "not-a-uuid", counter)).status).toBe(400);
    for (const body of [{}, { via: "cash" }, { via: "counter" }, { via: "counter", method: "fpx" }]) {
      expect((await takeDeposit(owner.cookie, made.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await paymentsOf(made.id)).toEqual([]);
    expect((await bookingRow(made.id)).status).toBe("tentative");
  });
});
