import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { holdRelease } from "../src/bookings/holds.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { authApp, inbox, makeStaff, MINUTE, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeVehicle } from "./fixtures.js";
import { SCHEDULER_KEY } from "./support.js";

const pg = useDb();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg, {}, (d) => ({ runDue: createDueRunner(pg.appPool, [holdRelease(d)]) }));

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();

const SERVICE: Record<string, string> = {};
let companyId: string;
let branchId: string;
let n = 0;

async function addService(code: string, bayType: "wash" | "general", priceSen: number, durationMin: number) {
  const [row] = await pg.db
    .insert(s.service)
    .values({
      code,
      name: { en: code },
      bayType,
      pricing: "size_class",
      isAddon: false,
      isWash: bayType === "wash",
      startsCareReminder: false,
      givesWarranty: false,
      bookableOnline: true,
      sort: ++n,
    })
    .returning();
  await pg.db
    .insert(s.serviceRate)
    .values(
      (["S", "M", "L", "XL"] as const).map((sizeClass) => ({ serviceId: row!.id, sizeClass, priceSen, durationMin })),
    );
  SERVICE[code] = row!.id;
}

// open 08:00–18:00 every day, with plenty of Bays so tests don't fight over time
async function makeBranch(bays = 20) {
  const i = ++n;
  const [branch] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `p${i}`,
      name: { en: `Test ${i}`, ms: `Ujian ${i}` },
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
  await pg.db.insert(s.bay).values(
    Array.from({ length: bays }, (_, b) => ({
      branchId: id,
      code: `G${b + 1}`,
      type: "general" as const,
      active: true,
    })),
  );
  await pg.db.insert(s.branchService).values(Object.values(SERVICE).map((serviceId) => ({ branchId: id, serviceId })));
  return id;
}

type Tier = (typeof s.customer.$inferInsert)["tier"];
type Language = (typeof s.customer.$inferInsert)["messageLanguage"];

async function makeMember(opts: { tier?: Tier; language?: Language; phone?: string } = {}) {
  const { cookie, me, phone } = await signInByOtp(t, pg.db, opts.phone);
  await pg.db
    .update(s.customer)
    .set({ tier: opts.tier ?? "silver", messageLanguage: opts.language ?? "en" })
    .where(eq(s.customer.id, me.customerId!));
  const vehicle = await makeVehicle(pg.db, me.customerId!);
  return { cookie, phone, customerId: me.customerId!, vehicleId: vehicle.id };
}
type Member = Awaited<ReturnType<typeof makeMember>>;

const TERMS_VERSION = 2;

type Booked = {
  id: string;
  code: string;
  status: string;
  holdExpiresAt: string | null;
  estimatedTotalSen: number;
  depositSen: number;
  checkoutId: string | null;
  termsVersion: number | null;
};

// each test books its own hour, so the Bays never run out
let hour = 0;
const nextStart = () => {
  const i = hour++;
  return myt(`2026-12-${String(14 + Math.floor(i / 9)).padStart(2, "0")} ${String(8 + (i % 9)).padStart(2, "0")}:00`);
};

const book = (m: Member, code: string, extra: Record<string, unknown> = { acceptTermsVersion: TERMS_VERSION }) =>
  t.post("club", "/api/club/bookings", {
    body: { branchId, vehicleId: m.vehicleId, serviceIds: [SERVICE[code]!], start: nextStart(), ...extra },
    cookie: m.cookie,
  });

async function booked(m: Member, code: string) {
  const res = await book(m, code);
  expect(res.status).toBe(201);
  return (await res.json()) as Booked;
}

type Checkout = {
  id: string;
  purpose: string;
  amountSen: number;
  status: string;
  expiresAt: string;
  secondsLeft: number;
  methods: string[];
  booking: { id: string; code: string; status: string };
};

const getCheckout = (cookie: string, id: string) => t.get("club", `/api/club/checkouts/${id}`, { cookie });
const checkoutNow = async (cookie: string, id: string) => (await (await getCheckout(cookie, id)).json()) as Checkout;
const simulate = (cookie: string, id: string, body: Record<string, unknown>) =>
  t.post("club", `/api/club/checkouts/${id}/simulate`, { body, cookie });
const succeed = { method: "duitnow_qr", outcome: "success" };
const fail = { method: "card", outcome: "failure" };

const deposits = (bookingId: string) => pg.db.select().from(s.payment).where(eq(s.payment.bookingId, bookingId));
const bell = (customerId: string) =>
  pg.db.select().from(s.notification).where(eq(s.notification.customerId, customerId));
const claims = (bookingId: string) => pg.db.select().from(s.bayClaim).where(eq(s.bayClaim.bookingId, bookingId));
const runDue = () => t.post("root", "/api/internal/run-due", { headers: { authorization: `Bearer ${SCHEDULER_KEY}` } });

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  companyId = company!.id;
  await addService("wash", "wash", 3000, 30);
  await addService("polish_300", "general", 30000, 60);
  await addService("polish_310", "general", 31000, 60);
  await pg.db.insert(s.bookingTermsVersion).values([
    {
      version: 1,
      body: { en: "Old terms" },
      depositRule: { refundBeforeCutoff: true },
      publishedAt: new Date("2025-11-01T01:00:00Z"),
    },
    {
      version: 2,
      body: { en: "Current terms" },
      depositRule: { refundBeforeCutoff: true },
      publishedAt: new Date("2026-06-01T01:00:00Z"),
    },
  ]);
  branchId = await makeBranch();
});

describe("the Deposit", () => {
  it("is RM100 on RM300 or more, held for 15 minutes with a checkout for it", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    expect(b).toMatchObject({
      status: "tentative",
      estimatedTotalSen: 31000,
      depositSen: 10000,
      holdExpiresAt: myt("2026-12-12 08:15"),
    });
    expect(b.checkoutId).toEqual(expect.any(String));
    expect((await booked(m, "polish_300")).depositSen).toBe(10000);
  });

  it("is measured after the Tier discount, so RM310 less 5% Gold is under RM300 and confirmed at once", async () => {
    const m = await makeMember({ tier: "gold" });
    const b = await booked(m, "polish_310");
    expect(b).toMatchObject({
      status: "confirmed",
      estimatedTotalSen: 29450,
      depositSen: 0,
      holdExpiresAt: null,
      checkoutId: null,
    });
    const [msg] = await inbox(pg.db, m.phone);
    expect(msg).toMatchObject({ channel: "whatsapp", event: "booking.confirmed", language: "en" });
    expect(msg!.body).toContain(b.code);
  });

  it("is shown with the availability", async () => {
    const m = await makeMember();
    const res = await t.get(
      "club",
      `/api/club/booking/availability?branchId=${branchId}&vehicleId=${m.vehicleId}&serviceIds=${SERVICE.polish_310}&date=2026-12-20`,
      { cookie: m.cookie },
    );
    expect(await res.json()).toMatchObject({ estimatedTotalSen: 31000, depositSen: 10000 });
  });
});

describe("GET /api/club/checkouts/{id}", () => {
  it("shows the amount, the hold countdown on the Demo Clock and the online methods", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const res = await getCheckout(m.cookie, b.checkoutId!);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: b.checkoutId,
      purpose: "deposit",
      amountSen: 10000,
      status: "open",
      expiresAt: myt("2026-12-12 08:15"),
      secondsLeft: 900,
      methods: ["duitnow_qr", "fpx", "card"],
      booking: { id: b.id, code: b.code, status: "tentative" },
      job: null,
      quotationRequestId: null,
    });
  });
});

describe("POST /api/club/checkouts/{id}/simulate", () => {
  it("on success records the Deposit and confirms the Booking", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const res = await simulate(m.cookie, b.checkoutId!, { method: "fpx", outcome: "success" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      outcome: "succeeded",
      checkout: { status: "succeeded", booking: { status: "confirmed" } },
    });

    const [paid, ...more] = await deposits(b.id);
    expect(more).toEqual([]);
    expect(paid).toMatchObject({
      kind: "deposit",
      channel: "online",
      method: "fpx",
      amountSen: 10000,
      status: "succeeded",
      companyId,
      branchId,
      recordedByLoginId: null,
      sourceKey: b.checkoutId,
    });
    expect(paid!.paidAt.toISOString()).toBe(t.now().toISOString());
    const audit = await pg.owner.query<{ action: string }>(
      "SELECT action FROM audit_log WHERE target_id IN ($1, $2) ORDER BY action",
      [b.id, paid!.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["booking.confirm", "booking.create", "payment.create"]);
  });

  it("on failure releases the Booking and its Bay time, and audits the release", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const res = await simulate(m.cookie, b.checkoutId!, fail);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      outcome: "failed",
      checkout: { status: "failed", secondsLeft: 0, booking: { status: "released" } },
    });
    expect(await deposits(b.id)).toEqual([]);
    expect(await claims(b.id)).toEqual([]);
    expect(await bell(m.customerId)).toEqual([]);

    const audit = await pg.owner.query(
      "SELECT action, actor_login_id, branch_id, customer_id, before, after FROM audit_log WHERE target_id = $1 AND action = 'booking.release'",
      [b.id],
    );
    expect(audit.rows).toEqual([
      {
        action: "booking.release",
        actor_login_id: expect.any(String),
        branch_id: branchId,
        customer_id: m.customerId,
        before: { status: "tentative" },
        after: { status: "released" },
      },
    ]);
  });

  it("on failure frees the Bay time for someone else", async () => {
    const tight = await makeBranch(1);
    const [first, second] = await Promise.all([makeMember(), makeMember()]);
    const body = (m: Member) => ({
      branchId: tight,
      vehicleId: m.vehicleId,
      serviceIds: [SERVICE.polish_310!],
      start: myt("2026-12-15 10:00"),
      acceptTermsVersion: TERMS_VERSION,
    });
    const held = await t.post("club", "/api/club/bookings", { body: body(first), cookie: first.cookie });
    expect(held.status).toBe(201);
    const taken = await t.post("club", "/api/club/bookings", { body: body(second), cookie: second.cookie });
    expect(taken.status).toBe(409);

    await simulate(first.cookie, ((await held.json()) as Booked).checkoutId!, fail);
    const retry = await t.post("club", "/api/club/bookings", { body: body(second), cookie: second.cookie });
    expect(retry.status).toBe(201);
  });

  it("after a failure gives the failure again, and a later success pays nothing", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const firstBody = await (await simulate(m.cookie, b.checkoutId!, fail)).json();
    for (const body of [succeed, fail]) {
      const res = await simulate(m.cookie, b.checkoutId!, body);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(firstBody);
    }
    const racing = await Promise.all([succeed, fail, succeed].map((body) => simulate(m.cookie, b.checkoutId!, body)));
    expect(racing.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await deposits(b.id)).toEqual([]);
    expect(await checkoutNow(m.cookie, b.checkoutId!)).toMatchObject({
      status: "failed",
      booking: { status: "released" },
    });
    const released = await pg.owner.query(
      "SELECT 1 FROM audit_log WHERE target_id = $1 AND action = 'booking.release'",
      [b.id],
    );
    expect(released.rowCount).toBe(1);
    expect((await inbox(pg.db, m.phone)).filter((msg) => msg.event === "booking.confirmed")).toEqual([]);
  });

  it("settles a success and a failure racing each other on one outcome", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const results = await Promise.all([succeed, fail].map((body) => simulate(m.cookie, b.checkoutId!, body)));
    const [a, z] = (await Promise.all(results.map((r) => r.json()))) as { outcome: string }[];
    expect(a).toEqual(z);
    const after = await checkoutNow(m.cookie, b.checkoutId!);
    expect(after.status).toBe(a!.outcome);
    expect(await deposits(b.id)).toHaveLength(a!.outcome === "succeeded" ? 1 : 0);
    expect(await claims(b.id)).toHaveLength(a!.outcome === "succeeded" ? 1 : 0);
  });

  it("gives the first result when repeated, and takes the Deposit once", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const first = await simulate(m.cookie, b.checkoutId!, succeed);
    const firstBody = await first.json();
    for (const body of [succeed, fail]) {
      const res = await simulate(m.cookie, b.checkoutId!, body);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(firstBody);
    }
    const racing = await Promise.all([1, 2, 3].map(() => simulate(m.cookie, b.checkoutId!, succeed)));
    expect(racing.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await deposits(b.id)).toHaveLength(1);
    const confirmed = await inbox(pg.db, m.phone);
    expect(confirmed.filter((msg) => msg.event === "booking.confirmed")).toHaveLength(1);
  });

  it("refuses to pay once the hold has run out on the Demo Clock, before and after run-due", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    t.advance(14 * MINUTE);
    expect((await checkoutNow(m.cookie, b.checkoutId!)).secondsLeft).toBe(60);

    t.advance(MINUTE);
    const late = await simulate(m.cookie, b.checkoutId!, succeed);
    expect(late.status).toBe(409);
    expect(((await late.json()) as { type: string }).type).toBe("/problems/checkout-expired");
    expect(await checkoutNow(m.cookie, b.checkoutId!)).toMatchObject({
      status: "expired",
      secondsLeft: 0,
    });

    expect((await runDue()).status).toBe(200);
    expect(await checkoutNow(m.cookie, b.checkoutId!)).toMatchObject({
      status: "expired",
      booking: { status: "released" },
    });
    expect((await simulate(m.cookie, b.checkoutId!, succeed)).status).toBe(409);
    expect(await deposits(b.id)).toEqual([]);
  });
});

describe("the Booking Terms", () => {
  type Options = { terms: { version: number; acceptedAt: string | null } | null };
  const options = async (m: Member) => {
    const res = await t.get("club", `/api/club/booking/options?branchId=${branchId}&vehicleId=${m.vehicleId}`, {
      cookie: m.cookie,
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Options;
  };

  it("come with the booking options, and acceptance is stored with its version and time", async () => {
    const m = await makeMember();
    expect((await options(m)).terms).toEqual({ version: 2, acceptedAt: null });

    for (const extra of [{}, { acceptTermsVersion: 1 }, { acceptTermsVersion: 3 }]) {
      const res = await book(m, "wash", extra);
      expect(res.status).toBe(422);
      expect(((await res.json()) as { type: string }).type).toBe("/problems/terms-not-accepted");
    }

    const accepted = await book(m, "wash", { acceptTermsVersion: 2 });
    expect(accepted.status).toBe(201);
    expect(((await accepted.json()) as Booked).termsVersion).toBe(2);
    expect((await options(m)).terms).toEqual({ version: 2, acceptedAt: t.now().toISOString() });

    // accepted once per version, so the next Booking needn't send it again
    t.advance(MINUTE);
    const later = await book(m, "wash", {});
    expect(later.status).toBe(201);
    expect(((await later.json()) as Booked).termsVersion).toBe(2);
    const rows = await pg.db.select().from(s.termsAcceptance).where(eq(s.termsAcceptance.customerId, m.customerId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "online", recordedByLoginId: null });
  });
});

describe("the Booking confirmed message", () => {
  it("goes to the Dev Inbox in the Customer's message language", async () => {
    const m = await makeMember({ language: "ms" });
    const b = await booked(m, "polish_310");
    await simulate(m.cookie, b.checkoutId!, succeed);
    const [msg] = await inbox(pg.db, m.phone);
    expect(msg).toMatchObject({
      channel: "whatsapp",
      toCustomerId: m.customerId,
      language: "ms",
      event: "booking.confirmed",
    });
    expect(msg!.body).toContain(b.code);
    expect(msg!.body).toContain("disahkan");
  });

  it("rings the in-app bell too, after the Deposit or at once when there is none", async () => {
    const m = await makeMember();
    const paid = await booked(m, "polish_310");
    expect(await bell(m.customerId)).toEqual([]);
    await simulate(m.cookie, paid.checkoutId!, succeed);
    const free = await booked(m, "wash");
    expect(free.status).toBe("confirmed");

    const rings = await bell(m.customerId);
    expect(rings.map((r) => r.params)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ bookingId: paid.id, code: paid.code }),
        expect.objectContaining({ bookingId: free.id, code: free.code }),
      ]),
    );
    expect(rings).toHaveLength(2);
    for (const ring of rings) {
      expect(ring).toMatchObject({ event: "booking.confirmed", readAt: null });
      expect(ring.params).toMatchObject({ branch: { en: expect.any(String) }, start: expect.any(String) });
    }
  });
});

describe("refusals", () => {
  const status = async (res: Response | Promise<Response>) => (await res).status;

  it("rejects any price or amount the client sends", async () => {
    const m = await makeMember();
    for (const field of ["priceSen", "totalSen", "estimatedTotalSen", "depositSen", "amountSen"]) {
      expect(await status(book(m, "polish_310", { acceptTermsVersion: 2, [field]: 1 })), field).toBe(400);
    }
    const b = await booked(m, "polish_310");
    for (const body of [
      { ...succeed, amountSen: 1 },
      { ...succeed, method: "cash" },
      // a counter method isn't an online one
      { ...succeed, method: "debit_card" },
      { method: "fpx", outcome: "maybe" },
      { method: "fpx" },
    ]) {
      expect(await status(simulate(m.cookie, b.checkoutId!, body)), JSON.stringify(body)).toBe(400);
    }
    expect(await status(getCheckout(m.cookie, "not-a-uuid"))).toBe(400);
    expect(await deposits(b.id)).toEqual([]);
  });

  it("treats another Customer's checkout the same as a missing one", async () => {
    const [mine, theirs] = await Promise.all([makeMember(), makeMember()]);
    const b = await booked(theirs, "polish_310");
    for (const id of [b.checkoutId!, crypto.randomUUID()]) {
      const get = await getCheckout(mine.cookie, id);
      const pay = await simulate(mine.cookie, id, succeed);
      expect([get.status, pay.status]).toEqual([404, 404]);
      expect(((await pay.json()) as { type: string }).type).toBe("/problems/not-found");
    }
    expect(await deposits(b.id)).toEqual([]);
  });

  it("refuses no session, the wrong site and an Admin session", async () => {
    const m = await makeMember();
    const b = await booked(m, "polish_310");
    const id = b.checkoutId!;
    const path = `/api/club/checkouts/${id}`;
    expect(await status(t.get("club", path))).toBe(401);
    expect(await status(t.post("club", `${path}/simulate`, { body: succeed }))).toBe(401);
    for (const site of ["admin", "root"] as const) {
      expect(await status(t.get(site, path, { cookie: m.cookie }))).toBe(403);
      expect(await status(t.post(site, `${path}/simulate`, { body: succeed, cookie: m.cookie }))).toBe(403);
    }
    const owner = await makeStaff(pg.db, "owner", null);
    const admin = await signInStaff(t, owner.email!);
    expect(await status(getCheckout(admin, id))).toBe(401);
    expect(await status(simulate(admin, id, succeed))).toBe(401);
    expect(await deposits(b.id)).toEqual([]);
  });

  it("lets a Staff member pay their own Deposit only as a Customer, never from the Admin Portal", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const m = await makeMember({ phone: desk.phone! });
    const b = await booked(m, "polish_310");
    const admin = await signInStaff(t, desk.email!);
    expect(await status(getCheckout(admin, b.checkoutId!))).toBe(401);
    expect(await status(simulate(admin, b.checkoutId!, succeed))).toBe(401);
    expect(await status(simulate(m.cookie, b.checkoutId!, succeed))).toBe(200);
  });
});
