import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import { sha256 } from "../src/auth/tokens.js";
import * as s from "../src/db/schema/index.js";
import { authApp, inbox, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer, makeVehicle } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();
// the clock reads Sat 12 Dec 2026, 08:30 MYT
const t = authApp(pg, {}, () => ({ storage: bucket.storage }));

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();
const TODAY = "2026-12-12";
const TERMS_VERSION = 1;

type Language = (typeof s.customer.$inferInsert)["messageLanguage"];
type Line = {
  serviceId: string | null;
  customDescription: string | null;
  priceSen: number;
  durationMin: number;
  tierDiscountable: boolean;
};
type AgreedWork = {
  version: number;
  status: string;
  approval: string | null;
  totalSen: number;
  bookedTotalSen: number;
  awaitingCustomer: boolean;
  lines: Line[];
};
type Job = {
  id: string;
  code: string;
  step: string;
  bookingId: string | null;
  sizeClass: string;
  assignedDetailerId: string | null;
  agreedWork: AgreedWork;
};

const SERVICE: Record<string, string> = {};
const RATE: Record<string, Record<string, [number, number]>> = {
  polish: { M: [30000, 180], L: [35000, 240] },
  wash: { M: [3000, 30], L: [4000, 60] },
  ceramic: { M: [60000, 210], L: [70000, 240] },
  film: { M: [100000, 480], L: [120000, 480] },
};

let companyId: string;
let branchId: string;
let otherBranchId: string;
const bays: string[] = [];
let n = 0;

const staff = {} as Record<"desk" | "manager" | "owner" | "otherDesk" | "otherManager" | "detailer" | "sales", string>;
let detailerId: string;
let secondDetailerId: string;
let otherDetailerId: string;
let salesId: string;
let ownDesk: { cookie: string; customerId: string };

async function addService(
  code: string,
  bayType: "wash" | "general",
  over: Partial<typeof s.service.$inferInsert> = {},
) {
  const [row] = await pg.db
    .insert(s.service)
    .values({
      code,
      name: { en: code, ms: `${code} (ms)` },
      bayType,
      pricing: "size_class",
      isAddon: false,
      isWash: bayType === "wash",
      startsCareReminder: false,
      givesWarranty: false,
      bookableOnline: true,
      sort: ++n,
      ...over,
    })
    .returning();
  await pg.db.insert(s.serviceRate).values(
    Object.entries(RATE[code]!).map(([sizeClass, [priceSen, durationMin]]) => ({
      serviceId: row!.id,
      sizeClass: sizeClass as "M" | "L",
      priceSen,
      durationMin,
    })),
  );
  SERVICE[code] = row!.id;
}

async function makeBranch(offers: string[]) {
  const i = ++n;
  const [branch] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `c${i}`,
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
  const made = await pg.db
    .insert(s.bay)
    .values(
      Array.from({ length: 40 }, (_, b) => ({
        branchId: id,
        code: `G${b + 1}`,
        type: "general" as const,
        active: true,
      })),
    )
    .returning();
  await pg.db.insert(s.branchService).values(offers.map((code) => ({ branchId: id, serviceId: SERVICE[code]! })));
  return { id, bays: made.map((b) => b.id) };
}

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  companyId = company!.id;
  await addService("polish", "general", { family: "polish" });
  await addService("wash", "wash");
  await addService("film", "general");
  await addService("ceramic", "general", { isAddon: true, requiresAnyOf: [SERVICE.polish!] });
  await pg.db.insert(s.bookingTermsVersion).values({
    version: TERMS_VERSION,
    body: { en: "Terms" },
    depositRule: { refundBeforeCutoff: true },
    publishedAt: new Date("2026-06-01T01:00:00Z"),
  });

  const branch = await makeBranch(["polish", "wash", "ceramic"]);
  branchId = branch.id;
  bays.push(...branch.bays);
  otherBranchId = (await makeBranch(["polish", "wash"])).id;

  const signIn = async (...args: Parameters<typeof makeStaff>) => {
    const row = await makeStaff(...args);
    return { row, cookie: await signInStaff(t, row.email!) };
  };
  staff.desk = (await signIn(pg.db, "front_desk", branchId)).cookie;
  staff.manager = (await signIn(pg.db, "branch_manager", branchId)).cookie;
  staff.owner = (await signIn(pg.db, "owner", null)).cookie;
  staff.otherDesk = (await signIn(pg.db, "front_desk", otherBranchId)).cookie;
  staff.otherManager = (await signIn(pg.db, "branch_manager", otherBranchId)).cookie;
  const detailer = await signIn(pg.db, "detailer", branchId);
  staff.detailer = detailer.cookie;
  detailerId = detailer.row.id;
  secondDetailerId = (await makeStaff(pg.db, "detailer", branchId)).id;
  otherDetailerId = (await makeStaff(pg.db, "detailer", otherBranchId)).id;
  const sales = await signIn(pg.db, "sales", null);
  staff.sales = sales.cookie;
  salesId = sales.row.id;
  const own = await makeCustomer(pg.db);
  ownDesk = {
    customerId: own.id,
    cookie: (await signIn(pg.db, "front_desk", branchId, { customerId: own.id, phone: own.phone })).cookie,
  };
});

// each staff-made Booking gets a Bay of its own, so they never clash
let nextBay = 0;
async function staffBooking(
  opts: { customerId?: string; kind?: "service" | "inspection_visit"; day?: string; services?: string[] } = {},
) {
  const customerId = opts.customerId ?? (await makeCustomer(pg.db)).id;
  const vehicle = await makeVehicle(pg.db, customerId);
  const timeRange = `[${myt(`${opts.day ?? TODAY} 16:00`)},${myt(`${opts.day ?? TODAY} 17:00`)})`;
  const bayId = bays[nextBay++]!;
  const [row] = await pg.db
    .insert(s.booking)
    .values({
      code: `S${uuid().slice(-8)}`,
      branchId,
      bayId,
      timeRange,
      customerId,
      vehicleId: vehicle.id,
      kind: opts.kind ?? "service",
      status: "confirmed",
      sizeClass: "M",
      depositRequiredSen: 0,
      source: "staff",
      createdByLoginId: uuid(),
      qrTokenHash: Buffer.from(uuid()),
    })
    .returning();
  await pg.db.insert(s.bookingLine).values(
    (opts.services ?? ["polish"]).map((code, i) => ({
      bookingId: row!.id,
      seq: i + 1,
      serviceId: SERVICE[code]!,
      priceSen: RATE[code]!.M![0],
      durationMin: RATE[code]!.M![1],
    })),
  );
  await pg.db.insert(s.bayClaim).values({ bayId, timeRange, bookingId: row!.id });
  return row!;
}

async function makeMember(language: Language = "en") {
  const { cookie, me, phone } = await signInByOtp(t, pg.db);
  await pg.db.update(s.customer).set({ messageLanguage: language }).where(eq(s.customer.id, me.customerId!));
  return { cookie, phone, customerId: me.customerId! };
}
type Member = Awaited<ReturnType<typeof makeMember>>;

// booked and paid for online: polish, RM300, with a RM100 Deposit by FPX
async function paidBooking(m: Member) {
  const vehicle = await makeVehicle(pg.db, m.customerId);
  const res = await t.post("club", "/api/club/bookings", {
    cookie: m.cookie,
    body: {
      branchId,
      vehicleId: vehicle.id,
      serviceIds: [SERVICE.polish],
      start: myt(`${TODAY} 11:00`),
      acceptTermsVersion: TERMS_VERSION,
    },
  });
  expect(res.status).toBe(201);
  const booked = (await res.json()) as { id: string; checkoutId: string };
  const paid = await t.post("club", `/api/club/checkouts/${booked.checkoutId}/simulate`, {
    cookie: m.cookie,
    body: { method: "fpx", outcome: "success" },
  });
  expect(paid.status).toBe(200);
  return booked.id;
}

const checkIn = (bookingId: string, body: Record<string, unknown> = { mileageKm: 42000 }, cookie = staff.desk) =>
  t.post("admin", `/api/admin/bookings/${bookingId}/check-in`, { cookie, body });

async function checkedIn(bookingId: string, body: Record<string, unknown> = { mileageKm: 42000 }) {
  const res = await checkIn(bookingId, body);
  expect(res.status).toBe(201);
  return (await res.json()) as Job;
}

async function beforePhoto(jobId: string, cookie = staff.desk) {
  const file = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#36c" } })
    .jpeg()
    .toBuffer();
  const asked = await t.post("admin", "/api/admin/uploads", {
    cookie,
    body: { purpose: "job_before", ownerId: jobId, contentType: "image/jpeg", bytes: file.length },
  });
  expect(asked.status).toBe(201);
  const presigned = (await asked.json()) as { uploadId: string; url: string; fields: Record<string, string> };
  expect((await postToBucket(presigned, file)).status).toBe(204);
  expect((await t.post("admin", `/api/admin/uploads/${presigned.uploadId}/complete`, { cookie })).status).toBe(201);
}

const ENGINE_BAY = { customDescription: "Engine bay cleaning", priceSen: 8000, durationMin: 30 };

const editWork = (jobId: string, lines: unknown[], cookie = staff.desk) =>
  t.put("admin", `/api/admin/jobs/${jobId}/agreed-work`, { cookie, body: { lines } });
const send = (jobId: string, mode = "send_to_customer", cookie = staff.desk) =>
  t.post("admin", `/api/admin/jobs/${jobId}/agreed-work/send`, { cookie, body: { mode } });
const revert = (jobId: string, cookie = staff.desk) =>
  t.post("admin", `/api/admin/jobs/${jobId}/agreed-work/revert`, { cookie });
const cancel = (jobId: string, cookie = staff.desk) =>
  t.post("admin", `/api/admin/jobs/${jobId}/cancel`, { cookie, body: { reason: "agreed_work_declined" } });
const assign = (jobId: string, detailerLoginId: string, cookie = staff.desk) =>
  t.post("admin", `/api/admin/jobs/${jobId}/assign`, { cookie, body: { detailerLoginId } });
const clubWork = (m: { cookie: string }, jobId: string) =>
  t.get("club", `/api/club/jobs/${jobId}/agreed-work`, { cookie: m.cookie });
const decide = (m: { cookie: string }, jobId: string, version: number, decision: string) =>
  t.post("club", `/api/club/jobs/${jobId}/agreed-work/${version}/decide`, { cookie: m.cookie, body: { decision } });

const jobOf = async (res: Response) => {
  expect(res.status).toBe(200);
  return (await res.json()) as Job;
};
const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;
const auditFor = async (targetIds: string[]) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string | null; customer_id: string; branch_id: string }>(
      "SELECT action, actor_login_id, customer_id, branch_id FROM audit_log WHERE target_id = ANY($1) ORDER BY id",
      [targetIds],
    )
  ).rows;

// a Job sent to the Customer at RM380, waiting for their decision
async function awaitingDecision(m: Member) {
  const job = await checkedIn(await paidBooking(m));
  await editWork(job.id, [{ serviceId: SERVICE.polish }, ENGINE_BAY]);
  await beforePhoto(job.id);
  const sent = await jobOf(await send(job.id));
  expect(sent.agreedWork).toMatchObject({ status: "proposed", awaitingCustomer: true, totalSen: 38000 });
  return sent;
}

describe("POST /api/admin/bookings/{id}/check-in", () => {
  it("turns a confirmed Booking into a Job, with Agreed Work v1 priced at the corrected Size Class", async () => {
    const booking = await staffBooking();
    const res = await checkIn(booking.id, {
      mileageKm: 42000,
      damageNotes: "Scratch on the rear bumper",
      sizeClass: "L",
      termsAcceptedVersion: TERMS_VERSION,
    });
    expect(res.status).toBe(201);
    const job = (await res.json()) as Job;
    expect(job).toMatchObject({
      step: "checked_in",
      bookingId: booking.id,
      branchId,
      customerId: booking.customerId,
      vehicleId: booking.vehicleId,
      sizeClass: "L",
      mileageKm: 42000,
      damageNotes: "Scratch on the rear bumper",
      assignedDetailerId: null,
      agreedWork: {
        version: 1,
        status: "proposed",
        approval: null,
        totalSen: 35000,
        bookedTotalSen: 30000,
        awaitingCustomer: false,
        lines: [
          {
            serviceId: SERVICE.polish,
            quotationLineId: null,
            name: { en: "polish", ms: "polish (ms)" },
            customDescription: null,
            priceSen: 35000,
            durationMin: 240,
            tierDiscountable: true,
          },
        ],
      },
    });

    const [after] = await pg.db.select().from(s.booking).where(eq(s.booking.id, booking.id));
    expect(after!.status).toBe("checked_in");
    const [car] = await pg.db.select().from(s.vehicle).where(eq(s.vehicle.id, booking.vehicleId));
    expect(car!.sizeClass).toBe("L");
    const claims = await pg.db.select().from(s.bayClaim).where(eq(s.bayClaim.bayId, booking.bayId));
    expect(claims).toEqual([expect.objectContaining({ jobId: job.id, bookingId: null, timeRange: booking.timeRange })]);
    const [row] = await pg.db.select().from(s.job).where(eq(s.job.id, job.id));
    expect(row).toMatchObject({ bayId: booking.bayId, occupiedRange: booking.timeRange });
    const events = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(events).toEqual([expect.objectContaining({ kind: "step", data: { step: "checked_in" } })]);
    expect((await auditFor([job.id])).map((a) => a.action)).toEqual(["job.checkin"]);
  });

  it("records the Booking Terms at check-in for a staff-made Booking or Inspection Visit", async () => {
    for (const kind of ["service", "inspection_visit"] as const) {
      const booking = await staffBooking({ kind });
      for (const body of [{ mileageKm: 1 }, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION + 1 }]) {
        const refused = await checkIn(booking.id, body);
        expect(refused.status, kind).toBe(422);
        expect(await problemType(refused)).toBe("/problems/terms-not-accepted");
      }
      await checkedIn(booking.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });

      const accepted = await pg.db
        .select()
        .from(s.termsAcceptance)
        .where(eq(s.termsAcceptance.customerId, booking.customerId));
      expect(accepted).toEqual([
        expect.objectContaining({ channel: "at_checkin", recordedByLoginId: expect.any(String) }),
      ]);
      const [after] = await pg.db.select().from(s.booking).where(eq(s.booking.id, booking.id));
      expect(after!.termsVersionId).toBe(accepted[0]!.termsVersionId);
      const audit = await pg.owner.query(
        "SELECT action FROM audit_log WHERE customer_id = $1 AND action = 'terms.accept'",
        [booking.customerId],
      );
      expect(audit.rowCount).toBe(1);
    }
  });

  it("needs no tick when the Customer accepted the Terms online", async () => {
    const m = await makeMember();
    const job = await checkedIn(await paidBooking(m));
    expect(job.agreedWork).toMatchObject({ totalSen: 30000, bookedTotalSen: 30000 });
    const accepted = await pg.db.select().from(s.termsAcceptance).where(eq(s.termsAcceptance.customerId, m.customerId));
    expect(accepted).toEqual([expect.objectContaining({ channel: "online" })]);
  });

  it("refuses a Booking that isn't confirmed or isn't today", async () => {
    const booking = await staffBooking();
    await checkedIn(booking.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    const again = await checkIn(booking.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/booking-not-confirmed");

    const tomorrow = await staffBooking({ day: "2026-12-13" });
    const early = await checkIn(tomorrow.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    expect(early.status).toBe(422);
    expect(await problemType(early)).toBe("/problems/not-today");
    expect(await pg.db.select().from(s.job).where(eq(s.job.bookingId, tomorrow.id))).toEqual([]);
  });

  it("rejects invalid input against the contract", async () => {
    const booking = await staffBooking();
    for (const body of [
      {},
      { mileageKm: -1 },
      { mileageKm: 1.5 },
      { mileageKm: 1, sizeClass: "XXL" },
      { mileageKm: 1, priceSen: 1 },
      { mileageKm: 1, bookingId: booking.id },
    ]) {
      expect((await checkIn(booking.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await checkIn("not-a-uuid")).status).toBe(400);
    expect((await checkIn(uuid())).status).toBe(404);
  });
});

describe("POST /api/admin/checkin/lookup", () => {
  type Found = { bookings: { id: string; termsToAccept: number | null; customer: { phone: string } }[] };
  const lookup = (body: Record<string, unknown>, cookie = staff.desk, site: "admin" | "club" = "admin") =>
    t.post(site, "/api/admin/checkin/lookup", { cookie, body: { branchId, ...body } });
  const found = async (res: Response) => {
    expect(res.status).toBe(200);
    return ((await res.json()) as Found).bookings.map((b) => b.id);
  };

  // what the Member App's QR holds; tests only need a known one
  async function withQr(bookingId: string, token: string) {
    await pg.db
      .update(s.booking)
      .set({ qrTokenHash: sha256(token) })
      .where(eq(s.booking.id, bookingId));
    return token;
  }

  it("finds today's confirmed Bookings at the Branch by QR, phone or plate", async () => {
    const m = await makeMember();
    const today = await staffBooking({ customerId: m.customerId });
    await staffBooking({ customerId: m.customerId, day: "2026-12-13" });
    await pg.db.update(s.vehicle).set({ plate: "VBA 2026" }).where(eq(s.vehicle.id, today.vehicleId));
    const token = await withQr(today.id, "k".repeat(43));

    const res = await lookup({ qrToken: token });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      bookings: [
        {
          id: today.id,
          code: today.code,
          kind: "service",
          source: "staff",
          start: myt(`${TODAY} 16:00`),
          readyAt: myt(`${TODAY} 17:00`),
          customer: { id: m.customerId, name: expect.any(String), phone: m.phone },
          vehicle: { id: today.vehicleId, plate: "VBA 2026", make: null, model: null, sizeClass: "M" },
          termsToAccept: TERMS_VERSION,
        },
      ],
    });
    expect(await found(await lookup({ phone: m.phone }))).toEqual([today.id]);
    expect(await found(await lookup({ plate: "vba-2026" }))).toEqual([today.id]);
    expect(await found(await lookup({ qrToken: "z".repeat(43) }))).toEqual([]);
    expect(await found(await lookup({ qrToken: "not a token" }))).toEqual([]);

    await checkedIn(today.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    expect(await found(await lookup({ qrToken: token }))).toEqual([]);
  });

  it("refuses another Branch, the wrong role, the actor's own Customer and the club site", async () => {
    const booking = await staffBooking();
    const token = await withQr(booking.id, "m".repeat(43));
    for (const cookie of [staff.otherDesk, staff.detailer, staff.sales]) {
      expect((await lookup({ qrToken: token }, cookie)).status).toBe(403);
    }
    const elsewhere = await t.post("admin", "/api/admin/checkin/lookup", {
      cookie: staff.otherDesk,
      body: { branchId: otherBranchId, qrToken: token },
    });
    expect(elsewhere.status).toBe(403);
    expect(await found(await lookup({ qrToken: token }, staff.owner))).toEqual([booking.id]);

    const own = await staffBooking({ customerId: ownDesk.customerId });
    const ownToken = await withQr(own.id, "n".repeat(43));
    expect((await lookup({ qrToken: ownToken }, ownDesk.cookie)).status).toBe(403);
    const [me] = await pg.db.select().from(s.customer).where(eq(s.customer.id, ownDesk.customerId));
    expect(await found(await lookup({ phone: me!.phone }, ownDesk.cookie))).toEqual([]);
    expect(await found(await lookup({ phone: me!.phone }))).toEqual([own.id]);

    expect((await lookup({ qrToken: token }, staff.desk, "club")).status).toBe(403);
    const signedOut = await t.post("admin", "/api/admin/checkin/lookup", { body: { branchId, qrToken: token } });
    expect(signedOut.status).toBe(401);
    for (const body of [{}, { phone: "0123" }, { qrToken: token, phone: me!.phone }, { plate: "" }]) {
      expect((await lookup(body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("Agreed Work", () => {
  it("can't be sent without a before photo", async () => {
    const job = await checkedIn((await staffBooking()).id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    const res = await send(job.id);
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/before-photo-needed");

    await beforePhoto(job.id);
    expect((await jobOf(await send(job.id))).agreedWork.status).toBe("agreed");
  });

  it("is priced by the server and follows the Add-on rules", async () => {
    const job = await checkedIn((await staffBooking()).id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    const edited = await jobOf(await editWork(job.id, [{ serviceId: SERVICE.polish }, { serviceId: SERVICE.ceramic }]));
    expect(edited.agreedWork).toMatchObject({ version: 1, status: "proposed", totalSen: 90000, bookedTotalSen: 30000 });

    for (const [lines, slug] of [
      [[{ serviceId: SERVICE.ceramic }], "add-on-rule"],
      [[{ serviceId: SERVICE.film }], "service-not-offered"],
      [[{ serviceId: uuid() }], "service-not-offered"],
      [[{ quotationLineId: uuid() }], "service-not-offered"],
    ] as const) {
      const res = await editWork(job.id, [...lines]);
      expect(res.status, slug).toBe(422);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    }
    for (const lines of [
      [{ serviceId: SERVICE.polish, priceSen: 1 }],
      [{ serviceId: SERVICE.polish }, { serviceId: SERVICE.polish }],
      [{ customDescription: "Extra", priceSen: -1, durationMin: 0 }],
      [{ customDescription: "Extra", durationMin: 0 }],
      [],
    ]) {
      expect((await editWork(job.id, lines)).status, JSON.stringify(lines)).toBe(400);
    }
    const [row] = await pg.db.select().from(s.agreedWork).where(eq(s.agreedWork.jobId, job.id));
    expect(row!.totalSen).toBe(90000);
  });

  it("is agreed at once when the total goes down, and the Customer is told", async () => {
    const m = await makeMember();
    const booking = await staffBooking({ customerId: m.customerId, services: ["polish", "wash"] });
    const job = await checkedIn(booking.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    expect(job.agreedWork.bookedTotalSen).toBe(33000);
    await editWork(job.id, [{ serviceId: SERVICE.polish }]);
    await beforePhoto(job.id);

    const sent = await jobOf(await send(job.id));
    expect(sent.agreedWork).toMatchObject({ status: "agreed", approval: "price_down", awaitingCustomer: false });
    const [msg] = await inbox(pg.db, m.phone);
    expect(msg).toMatchObject({ channel: "whatsapp", event: "agreed_work.changed", toCustomerId: m.customerId });
    expect(msg!.body).toContain("RM300.00");
    expect((await auditFor([job.id])).map((a) => a.action)).toEqual([
      "job.checkin",
      "agreed_work.send",
      "agreed_work.agree",
    ]);
  });

  it("a price increase waits for the Customer's decision, asked in their language", async () => {
    const m = await makeMember("ms");
    const job = await awaitingDecision(m);
    const refused = await assign(job.id, detailerId);
    expect(refused.status).toBe(409);
    expect(await problemType(refused)).toBe("/problems/agreed-work-not-agreed");

    const [msg] = await inbox(pg.db, m.phone);
    expect(msg).toMatchObject({ channel: "whatsapp", event: "agreed_work.approve", language: "ms" });
    expect(msg!.body).toContain("RM380.00");
    expect(msg!.body).toContain(`https://club.wg.test/jobs/${job.id}/agreed-work`);
    const bell = await pg.db.select().from(s.notification).where(eq(s.notification.customerId, m.customerId));
    expect(bell).toContainEqual(
      expect.objectContaining({
        event: "agreed_work.approve",
        params: expect.objectContaining({ jobId: job.id, version: 1, totalSen: 38000, bookedTotalSen: 30000 }),
      }),
    );

    const shown = await clubWork(m, job.id);
    expect(shown.status).toBe(200);
    expect(await shown.json()).toMatchObject({
      jobId: job.id,
      jobCode: job.code,
      version: 1,
      status: "proposed",
      awaitingCustomer: true,
      totalSen: 38000,
      bookedTotalSen: 30000,
    });

    const agreed = await decide(m, job.id, 1, "agree");
    expect(agreed.status).toBe(200);
    expect(await agreed.json()).toMatchObject({ status: "agreed", approval: "in_app", awaitingCustomer: false });
    expect((await decide(m, job.id, 1, "decline")).status).toBe(409);
    const events = await pg.db
      .select()
      .from(s.jobEvent)
      .where(and(eq(s.jobEvent.jobId, job.id), eq(s.jobEvent.kind, "agreed_work")))
      .orderBy(s.jobEvent.id);
    expect(events.map((e) => (e.data as { action: string }).action)).toEqual(["edit", "sent", "agree"]);
    expect((await auditFor([job.id])).map((a) => a.action)).toEqual([
      "job.checkin",
      "agreed_work.send",
      "agreed_work.agree",
    ]);

    expect((await jobOf(await assign(job.id, detailerId))).step).toBe("in_progress");
  });

  it("is agreed when the Customer confirms a price increase in person", async () => {
    const m = await makeMember();
    const job = await checkedIn(await paidBooking(m));
    await editWork(job.id, [{ serviceId: SERVICE.polish }, ENGINE_BAY]);
    await beforePhoto(job.id);
    const sent = await jobOf(await send(job.id, "confirmed_in_person"));
    expect(sent.agreedWork).toMatchObject({ status: "agreed", approval: "in_person", totalSen: 38000 });
    expect((await inbox(pg.db, m.phone)).filter((msg) => msg.event.startsWith("agreed_work"))).toEqual([]);
  });

  it("proposes a new version when edited after sending, and the old one can't be decided", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m);
    const edited = await jobOf(
      await editWork(job.id, [{ serviceId: SERVICE.polish }, { ...ENGINE_BAY, priceSen: 5000 }]),
    );
    expect(edited.agreedWork).toMatchObject({
      version: 2,
      status: "proposed",
      awaitingCustomer: false,
      totalSen: 35000,
    });
    const versions = await pg.db.select().from(s.agreedWork).where(eq(s.agreedWork.jobId, job.id));
    expect(versions.map((v) => [v.version, v.status]).sort()).toEqual([
      [1, "superseded"],
      [2, "proposed"],
    ]);

    const stale = await decide(m, job.id, 1, "agree");
    expect(stale.status).toBe(409);
    expect(await problemType(stale)).toBe("/problems/agreed-work-closed");
    // not sent yet
    expect((await decide(m, job.id, 2, "agree")).status).toBe(409);
    await send(job.id);
    expect((await decide(m, job.id, 2, "agree")).status).toBe(200);
  });

  it("after a decline, Front Desk can go back to the booked work", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m);
    const declined = await decide(m, job.id, 1, "decline");
    expect(await declined.json()).toMatchObject({ status: "declined", awaitingCustomer: false });

    const reverted = await jobOf(await revert(job.id));
    expect(reverted.agreedWork).toMatchObject({
      version: 2,
      status: "agreed",
      approval: "price_down",
      totalSen: 30000,
      lines: [expect.objectContaining({ serviceId: SERVICE.polish, priceSen: 30000 })],
    });
    expect((await revert(job.id)).status).toBe(409);
    expect((await cancel(job.id)).status).toBe(409);
  });

  it("declined and cancelled refunds the Deposit in full to its original method", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m);
    expect((await cancel(job.id)).status).toBe(409);
    expect((await decide(m, job.id, 1, "decline")).status).toBe(200);

    const cancelled = await jobOf(await cancel(job.id));
    expect(cancelled.step).toBe("cancelled");
    const [deposit] = await pg.db
      .select()
      .from(s.payment)
      .where(and(eq(s.payment.bookingId, cancelled.bookingId!), eq(s.payment.kind, "deposit")));
    const refunds = await pg.db.select().from(s.payment).where(eq(s.payment.refundsPaymentId, deposit!.id));
    expect(refunds).toEqual([
      expect.objectContaining({
        jobId: job.id,
        bookingId: null,
        kind: "refund",
        channel: "online",
        method: "fpx",
        amountSen: 10000,
        status: "succeeded",
        branchId,
        companyId,
      }),
    ]);
    const [booking] = await pg.db.select().from(s.booking).where(eq(s.booking.id, cancelled.bookingId!));
    expect(booking!.depositOutcome).toBe("refunded");
    expect(await pg.db.select().from(s.bayClaim).where(eq(s.bayClaim.jobId, job.id))).toEqual([]);
    const audit = await auditFor([job.id, refunds[0]!.id]);
    expect(audit.map((a) => a.action)).toEqual([
      "job.checkin",
      "agreed_work.send",
      "agreed_work.decline",
      "job.cancel",
      "payment.refund",
    ]);
    expect(audit.find((a) => a.action === "agreed_work.decline")!.customer_id).toBe(m.customerId);

    // a repeat refunds nothing more
    expect((await cancel(job.id)).status).toBe(409);
    expect(await pg.db.select().from(s.payment).where(eq(s.payment.refundsPaymentId, deposit!.id))).toHaveLength(1);
  });
});

describe("assigning a Detailer", () => {
  async function agreedJob() {
    const job = await checkedIn((await staffBooking()).id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION });
    await beforePhoto(job.id);
    await send(job.id);
    return job;
  }

  it("Front Desk assigns at check-in; reassigning later needs a Branch Manager or the Owner", async () => {
    const job = await agreedJob();
    const assigned = await jobOf(await assign(job.id, detailerId));
    expect(assigned).toMatchObject({ step: "in_progress", assignedDetailerId: detailerId });
    const events = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["assign", "step"]));
    expect(events.filter((e) => e.kind === "step").map((e) => e.data)).toContainEqual({ step: "in_progress" });

    const late = await assign(job.id, secondDetailerId);
    expect(late.status).toBe(403);
    for (const cookie of [staff.manager, staff.owner]) {
      const res = await jobOf(await assign(job.id, secondDetailerId, cookie));
      expect(res).toMatchObject({ step: "in_progress", assignedDetailerId: secondDetailerId });
    }
    expect((await auditFor([job.id])).filter((a) => a.action === "job.assign")).toHaveLength(3);
  });

  it("only takes an active Detailer of the Job's Branch", async () => {
    const job = await agreedJob();
    const inactive = await makeStaff(pg.db, "detailer", branchId, { staffActive: false });
    for (const id of [otherDetailerId, salesId, inactive.id, uuid()]) {
      const res = await assign(job.id, id);
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/not-a-detailer");
    }
  });
});

describe("who is refused", () => {
  type Call = (id: string, cookie: string | undefined, site?: "admin" | "club") => Response | Promise<Response>;
  const adminCalls: Record<string, { call: Call; on: "booking" | "job" }> = {
    "check-in": {
      on: "booking",
      call: (id, cookie, site = "admin") =>
        t.post(site, `/api/admin/bookings/${id}/check-in`, {
          cookie,
          body: { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION },
        }),
    },
    edit: {
      on: "job",
      call: (id, cookie, site = "admin") =>
        t.put(site, `/api/admin/jobs/${id}/agreed-work`, { cookie, body: { lines: [ENGINE_BAY] } }),
    },
    send: {
      on: "job",
      call: (id, cookie, site = "admin") =>
        t.post(site, `/api/admin/jobs/${id}/agreed-work/send`, { cookie, body: { mode: "confirmed_in_person" } }),
    },
    revert: {
      on: "job",
      call: (id, cookie, site = "admin") => t.post(site, `/api/admin/jobs/${id}/agreed-work/revert`, { cookie }),
    },
    cancel: {
      on: "job",
      call: (id, cookie, site = "admin") =>
        t.post(site, `/api/admin/jobs/${id}/cancel`, { cookie, body: { reason: "agreed_work_declined" } }),
    },
    assign: {
      on: "job",
      call: (id, cookie, site = "admin") =>
        t.post(site, `/api/admin/jobs/${id}/assign`, { cookie, body: { detailerLoginId: detailerId } }),
    },
  };

  async function targets(customerId?: string) {
    const booking = await staffBooking(customerId ? { customerId } : {});
    const job = await checkedIn((await staffBooking(customerId ? { customerId } : {})).id, {
      mileageKm: 1,
      termsAcceptedVersion: TERMS_VERSION,
    });
    await beforePhoto(job.id, staff.manager);
    return { booking: booking.id, job: job.id };
  }

  it("refuses another Branch, the wrong role and the actor's own Customer on every admin endpoint", async () => {
    const theirs = await targets();
    const own = await targets(ownDesk.customerId);
    const refused: Record<string, [string, typeof theirs]> = {
      "another Branch's Front Desk": [staff.otherDesk, theirs],
      "another Branch's Manager": [staff.otherManager, theirs],
      "a Detailer": [staff.detailer, theirs],
      Sales: [staff.sales, theirs],
      "Front Desk whose own Customer it is": [ownDesk.cookie, own],
    };
    for (const [name, { call, on }] of Object.entries(adminCalls)) {
      for (const [who, [cookie, target]] of Object.entries(refused)) {
        const res = await call(target[on], cookie);
        expect(res.status, `${name}: ${who}`).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
    const [booking] = await pg.db.select().from(s.booking).where(eq(s.booking.id, own.booking));
    expect(booking!.status).toBe("confirmed");
    const [job] = await pg.db.select().from(s.job).where(eq(s.job.id, theirs.job));
    expect(job).toMatchObject({ step: "checked_in", assignedDetailerId: null });
  });

  it("refuses the club site and no session on every admin endpoint", async () => {
    const target = await targets();
    const m = await makeMember();
    for (const [name, { call, on }] of Object.entries(adminCalls)) {
      expect((await call(target[on], m.cookie, "club")).status, name).toBe(403);
      expect((await call(target[on], staff.desk, "club")).status, name).toBe(403);
      expect((await call(target[on], undefined)).status, name).toBe(401);
      expect((await call(target[on], m.cookie)).status, name).toBe(401);
    }
  });

  it("lets the Owner check in at any Branch", async () => {
    const booking = await staffBooking();
    const res = await checkIn(booking.id, { mileageKm: 1, termsAcceptedVersion: TERMS_VERSION }, staff.owner);
    expect(res.status).toBe(201);
  });

  it("treats someone else's Job on the club site like a missing one", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m);
    const other = await makeMember();
    for (const id of [job.id, uuid()]) {
      for (const res of [await clubWork(other, id), await decide(other, id, 1, "agree")]) {
        expect(res.status).toBe(404);
        expect(await problemType(res)).toBe("/problems/not-found");
      }
    }
    // a Staff member's own Customer decides as a Customer, never from the Admin Portal
    expect((await t.get("admin", `/api/club/jobs/${job.id}/agreed-work`, { cookie: m.cookie })).status).toBe(403);
    expect((await clubWork({ cookie: staff.owner }, job.id)).status).toBe(401);
    expect((await decide({ cookie: staff.owner }, job.id, 1, "agree")).status).toBe(401);
    expect((await decide(m, job.id, 1, "maybe")).status).toBe(400);
    expect((await decide(m, job.id, 0, "agree")).status).toBe(400);
    expect((await clubWork(m, job.id)).status).toBe(200);
    expect(
      (await pg.db.select().from(s.agreedWork).where(eq(s.agreedWork.jobId, job.id))).map((v) => v.status),
    ).toEqual(["proposed"]);
  });
});
