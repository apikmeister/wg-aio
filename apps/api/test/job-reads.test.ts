import { eq } from "drizzle-orm";
import sharp from "sharp";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import { sha256 } from "../src/auth/tokens.js";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg, {}, () => ({ storage: bucket.storage }));

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();
const TODAY = "2026-12-12";
const TERMS_VERSION = 1;

const SERVICE: Record<string, string> = {};
const RATE: Record<string, Record<"M" | "L", [number, number]>> = {
  polish: { M: [30000, 180], L: [35000, 240] },
  wash: { M: [3000, 30], L: [4000, 60] },
  ceramic: { M: [60000, 210], L: [70000, 240] },
};
const NAMES: Record<string, string> = { polish: "Basic Polish", wash: "Premium Car Wash", ceramic: "Ceramic Coating" };

let companyId: string;
let branchId: string;
let otherBranchId: string;
const staff = {} as Record<"desk" | "manager" | "owner" | "otherDesk" | "detailer" | "sales", string>;
let detailer: { id: string; name: string };
let secondDetailer: { id: string; name: string };
let ownDesk: { cookie: string; customerId: string };
let n = 0;

async function addService(code: string, over: Partial<typeof s.service.$inferInsert> = {}) {
  const [row] = await pg.db
    .insert(s.service)
    .values({
      code,
      name: { en: NAMES[code]!, ms: `${NAMES[code]} (ms)` },
      bayType: code === "wash" ? "wash" : "general",
      pricing: "size_class",
      isAddon: false,
      isWash: code === "wash",
      startsCareReminder: false,
      givesWarranty: false,
      bookableOnline: true,
      sort: ++n,
      ...over,
    })
    .returning();
  await pg.db.insert(s.serviceRate).values(
    (["M", "L"] as const).map((sizeClass) => ({
      serviceId: row!.id,
      sizeClass,
      priceSen: RATE[code]![sizeClass][0],
      durationMin: RATE[code]![sizeClass][1],
    })),
  );
  SERVICE[code] = row!.id;
}

async function makeBranch() {
  const i = ++n;
  const [branch] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `r${i}`,
      name: { en: `Branch ${i}`, ms: `Cawangan ${i}` },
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
    Array.from({ length: 20 }, (_, b) => ({
      branchId: id,
      code: `G${b + 1}`,
      type: "general" as const,
      active: true,
    })),
  );
  await pg.db.insert(s.branchService).values(Object.values(SERVICE).map((serviceId) => ({ branchId: id, serviceId })));
  return { id, name: branch!.name };
}

let branchName: unknown;

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  companyId = company!.id;
  await addService("polish", { family: "polish" });
  await addService("wash");
  await addService("ceramic", { isAddon: true, requiresAnyOf: [SERVICE.polish!] });
  await pg.db.insert(s.bookingTermsVersion).values({
    version: TERMS_VERSION,
    body: { en: "Terms" },
    depositRule: { refundBeforeCutoff: true },
    publishedAt: new Date("2026-06-01T01:00:00Z"),
  });
  const branch = await makeBranch();
  branchId = branch.id;
  branchName = branch.name;
  otherBranchId = (await makeBranch()).id;

  const signIn = async (...args: Parameters<typeof makeStaff>) => {
    const row = await makeStaff(...args);
    return { row, cookie: await signInStaff(t, row.email!) };
  };
  staff.desk = (await signIn(pg.db, "front_desk", branchId)).cookie;
  staff.manager = (await signIn(pg.db, "branch_manager", branchId)).cookie;
  staff.owner = (await signIn(pg.db, "owner", null)).cookie;
  staff.otherDesk = (await signIn(pg.db, "front_desk", otherBranchId)).cookie;
  staff.sales = (await signIn(pg.db, "sales", null)).cookie;
  const amir = await signIn(pg.db, "detailer", branchId, { staffDisplayName: "Amir" });
  staff.detailer = amir.cookie;
  detailer = { id: amir.row.id, name: "Amir" };
  const hafiz = await makeStaff(pg.db, "detailer", branchId, { staffDisplayName: "Hafiz" });
  secondDetailer = { id: hafiz.id, name: "Hafiz" };
  await makeStaff(pg.db, "detailer", branchId, { staffDisplayName: "Gone", staffActive: false });
  await makeStaff(pg.db, "detailer", otherBranchId, { staffDisplayName: "Elsewhere" });
  const own = await makeCustomer(pg.db);
  ownDesk = {
    customerId: own.id,
    cookie: (await signIn(pg.db, "front_desk", branchId, { customerId: own.id, phone: own.phone })).cookie,
  };
});

async function makeMember() {
  const { cookie, me, phone } = await signInByOtp(t, pg.db);
  await pg.db.update(s.customer).set({ name: "Ahmad Test" }).where(eq(s.customer.id, me.customerId!));
  return { cookie, phone, customerId: me.customerId! };
}
type Member = Awaited<ReturnType<typeof makeMember>>;

// booked and paid for online at 11:00: polish, RM300, on a Civic
async function paidBooking(m: Member, services = ["polish"]) {
  const [vehicle] = await pg.db
    .insert(s.vehicle)
    .values({
      ownerCustomerId: m.customerId,
      plate: "WXY 8812",
      make: "Honda",
      model: "Civic FE",
      sizeClass: "M",
      isStock: false,
    })
    .returning();
  const start = myt(`${TODAY} 11:00`);
  const res = await t.post("club", "/api/club/bookings", {
    cookie: m.cookie,
    body: {
      branchId,
      vehicleId: vehicle!.id,
      serviceIds: services.map((c) => SERVICE[c]),
      start,
      acceptTermsVersion: TERMS_VERSION,
    },
  });
  expect(res.status).toBe(201);
  const booked = (await res.json()) as { id: string; checkoutId: string | null; code: string };
  if (booked.checkoutId) {
    const paid = await t.post("club", `/api/club/checkouts/${booked.checkoutId}/simulate`, {
      cookie: m.cookie,
      body: { method: "fpx", outcome: "success" },
    });
    expect(paid.status).toBe(200);
  }
  return { ...booked, vehicleId: vehicle!.id, start };
}

type Job = { id: string; code: string; step: string; agreedWork: { status: string; awaitingCustomer: boolean } };

async function checkedIn(bookingId: string, body: Record<string, unknown> = { mileageKm: 42000 }) {
  const res = await t.post("admin", `/api/admin/bookings/${bookingId}/check-in`, { cookie: staff.desk, body });
  expect(res.status).toBe(201);
  return (await res.json()) as Job;
}

async function addPhoto(jobId: string, purpose = "job_before", cookie = staff.desk) {
  const file = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#36c" } })
    .jpeg()
    .toBuffer();
  const asked = await t.post("admin", "/api/admin/uploads", {
    cookie,
    body: { purpose, ownerId: jobId, contentType: "image/jpeg", bytes: file.length },
  });
  expect(asked.status).toBe(201);
  const presigned = (await asked.json()) as { uploadId: string; url: string; fields: Record<string, string> };
  expect((await postToBucket(presigned, file)).status).toBe(204);
  const done = await t.post("admin", `/api/admin/uploads/${presigned.uploadId}/complete`, { cookie });
  expect(done.status).toBe(201);
  return ((await done.json()) as { id: string }).id;
}

const BUMPER_TOUCH_UP = { customDescription: "Bumper scratch touch-up", priceSen: 8000, durationMin: 30 };
const send = (jobId: string, mode = "send_to_customer") =>
  t.post("admin", `/api/admin/jobs/${jobId}/agreed-work/send`, { cookie: staff.desk, body: { mode } });
const assign = (jobId: string, detailerLoginId: string) =>
  t.post("admin", `/api/admin/jobs/${jobId}/assign`, { cookie: staff.desk, body: { detailerLoginId } });
const problemOf = async (res: Response) => (await res.json()) as { type: string; refusal?: string };

// a Job sent to the Customer at RM380, waiting for their decision
async function awaitingDecision(m: Member, checkIn: Record<string, unknown> = { mileageKm: 42000 }) {
  const job = await checkedIn((await paidBooking(m)).id, checkIn);
  const edited = await t.put("admin", `/api/admin/jobs/${job.id}/agreed-work`, {
    cookie: staff.desk,
    body: { lines: [{ serviceId: SERVICE.polish }, BUMPER_TOUCH_UP] },
  });
  expect(edited.status).toBe(200);
  await addPhoto(job.id);
  expect((await send(job.id)).status).toBe(200);
  return job;
}

describe("GET /api/club/jobs/{id}", () => {
  const tracker = (cookie: string | undefined, id: string, site: "club" | "admin" = "club") =>
    t.get(site, `/api/club/jobs/${id}`, { cookie });

  it("shows the Customer their Job's steps, Detailer and before photos as 5-minute links", async () => {
    const m = await makeMember();
    const booked = await paidBooking(m);
    const job = await checkedIn(booked.id);
    const before = await addPhoto(job.id);
    await addPhoto(job.id, "job_progress");
    expect((await send(job.id)).status).toBe(200);
    expect((await assign(job.id, detailer.id)).status).toBe(200);

    const res = await tracker(m.cookie, job.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = (await res.json()) as { photos: { url: string }[] };
    expect(body).toEqual({
      id: job.id,
      code: job.code,
      step: "in_progress",
      branch: {
        id: branchId,
        code: expect.any(String),
        name: branchName,
        phone: expect.stringMatching(/^\+60/),
        whatsapp: expect.stringMatching(/^\+60/),
      },
      vehicle: { id: booked.vehicleId, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
      readyAround: myt(`${TODAY} 14:00`),
      steps: [
        { step: "checked_in", at: expect.any(String) },
        { step: "in_progress", at: expect.any(String) },
      ],
      detailerName: "Amir",
      agreedWork: { version: 1, status: "agreed", awaitingCustomer: false },
      photos: [{ id: before, purpose: "job_before", url: expect.any(String), expiresAt: "2026-12-12T00:05:00.000Z" }],
      serviceCodes: ["polish"],
      quotedCode: null,
      receipt: null,
    });
    const image = await fetch(body.photos[0]!.url);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/webp");
  });

  it("gives a collected Job its receipt: money kept and the Points it earned", async () => {
    const m = await makeMember();
    const booked = await paidBooking(m);
    const job = await checkedIn(booked.id);
    await addPhoto(job.id);
    expect((await send(job.id)).status).toBe(200);
    const [deposit] = await pg.db.select().from(s.payment).where(eq(s.payment.bookingId, booked.id));
    await pg.db.update(s.job).set({ step: "collected", collectedAt: t.now() }).where(eq(s.job.id, job.id));
    await pg.db.insert(s.pointsLot).values({
      customerId: m.customerId,
      companyId,
      category: "job_payment",
      amount: 300,
      remaining: 300,
      earnedAt: t.now(),
      availableAt: t.now(),
      expiresAt: new Date("2027-12-12T00:00:00Z"),
      qualifying: true,
      status: "available",
      jobId: job.id,
      sourceKey: `earn:${job.id}`,
    });

    const res = await tracker(m.cookie, job.id);
    expect(await res.json()).toMatchObject({
      step: "collected",
      serviceCodes: ["polish"],
      quotedCode: null,
      receipt: { paidSen: deposit!.amountSen, pointsEarned: 300 },
    });
  });

  it("says when a change to the Agreed Work waits for the Customer", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m);
    const res = await tracker(m.cookie, job.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      step: "checked_in",
      detailerName: null,
      steps: [{ step: "checked_in", at: expect.any(String) }],
      agreedWork: { version: 1, status: "proposed", awaitingCustomer: true },
    });
  });

  it("treats someone else's Job like a missing one, and refuses the admin site and Staff", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m);
    const other = await makeMember();
    for (const id of [job.id, uuid()]) {
      const res = await tracker(other.cookie, id);
      expect(res.status).toBe(404);
      expect((await problemOf(res)).type).toBe("/problems/not-found");
    }
    expect((await tracker(m.cookie, job.id, "admin")).status).toBe(403);
    expect((await tracker(staff.owner, job.id)).status).toBe(401);
    expect((await tracker(undefined, job.id)).status).toBe(401);
    expect((await tracker(m.cookie, "not-an-id")).status).toBe(400);
  });
});

describe("GET /api/club/jobs/{id}/agreed-work", () => {
  it("shows the booked lines and the damage notes beside the new version", async () => {
    const m = await makeMember();
    const job = await awaitingDecision(m, { mileageKm: 42000, damageNotes: "Scratch on the rear bumper" });
    const res = await t.get("club", `/api/club/jobs/${job.id}/agreed-work`, { cookie: m.cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      totalSen: 38000,
      bookedTotalSen: 30000,
      damageNotes: "Scratch on the rear bumper",
      bookedLines: [
        {
          serviceId: SERVICE.polish,
          quotationLineId: null,
          name: { en: "Basic Polish", ms: "Basic Polish (ms)" },
          customDescription: null,
          priceSen: 30000,
          durationMin: 180,
          tierDiscountable: true,
        },
      ],
      lines: [
        expect.objectContaining({ serviceId: SERVICE.polish, priceSen: 30000 }),
        expect.objectContaining({ customDescription: "Bumper scratch touch-up", priceSen: 8000 }),
      ],
    });
  });
});

describe("GET /api/admin/jobs/{id}/check-in", () => {
  const read = (cookie: string | undefined, id: string, site: "club" | "admin" = "admin") =>
    t.get(site, `/api/admin/jobs/${id}/check-in`, { cookie });

  it("gives the check-in screen the Job, its before photos, the Services at its Size Class and the Detailers", async () => {
    const m = await makeMember();
    const booked = await paidBooking(m);
    const job = await checkedIn(booked.id, { mileageKm: 42000, sizeClass: "L" });
    const before = await addPhoto(job.id);
    await addPhoto(job.id, "job_progress");

    for (const cookie of [staff.desk, staff.manager, staff.owner]) {
      const res = await read(cookie, job.id);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        job: expect.objectContaining({ id: job.id, step: "checked_in", sizeClass: "L", mileageKm: 42000 }),
        bookingCode: booked.code,
        customer: { id: m.customerId, name: "Ahmad Test" },
        vehicle: { id: booked.vehicleId, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
        bay: { id: expect.any(String), code: expect.any(String) },
        photos: [{ id: before, purpose: "job_before", url: expect.any(String), expiresAt: expect.any(String) }],
        services: [
          expect.objectContaining({ id: SERVICE.polish, name: { en: "Basic Polish", ms: "Basic Polish (ms)" } }),
          expect.objectContaining({ id: SERVICE.wash, priceSen: 4000, durationMin: 60 }),
          expect.objectContaining({ id: SERVICE.ceramic, isAddOn: true, priceSen: 70000 }),
        ],
        addOnRules: { requires: [{ serviceId: SERVICE.ceramic, anyOf: [SERVICE.polish] }], atMostOne: [] },
        detailers: [
          { id: detailer.id, name: "Amir" },
          { id: secondDetailer.id, name: "Hafiz" },
        ],
      });
    }
  });

  it("refuses another Branch, the wrong role, the actor's own Customer and the club site", async () => {
    const m = await makeMember();
    const job = await checkedIn((await paidBooking(m)).id);
    for (const cookie of [staff.otherDesk, staff.detailer, staff.sales]) {
      const res = await read(cookie, job.id);
      expect(res.status).toBe(403);
      expect((await problemOf(res)).type).toBe("/problems/forbidden");
    }
    expect((await read(staff.desk, uuid())).status).toBe(404);
    expect((await read(staff.desk, job.id, "club")).status).toBe(403);
    expect((await read(m.cookie, job.id)).status).toBe(401);
    expect((await read(undefined, job.id)).status).toBe(401);
    expect((await read(staff.desk, "nope")).status).toBe(400);
  });

  it("refuses the actor's own Customer's Job", async () => {
    const [vehicle] = await pg.db
      .insert(s.vehicle)
      .values({ ownerCustomerId: ownDesk.customerId, plate: "VAA 1", sizeClass: "M", isStock: false })
      .returning();
    const [bay] = await pg.db.select().from(s.bay).where(eq(s.bay.branchId, branchId)).limit(1);
    const range = `[${myt(`${TODAY} 16:00`)},${myt(`${TODAY} 17:00`)})`;
    const [job] = await pg.db
      .insert(s.job)
      .values({
        code: `J${uuid().slice(-8)}`,
        branchId,
        bayId: bay!.id,
        customerId: ownDesk.customerId,
        vehicleId: vehicle!.id,
        step: "checked_in",
        sizeClass: "M",
        mileageKm: 1,
        occupiedRange: range,
      })
      .returning();
    const res = await read(ownDesk.cookie, job!.id);
    expect(res.status).toBe(403);
  });
});

describe("POST /api/admin/checkin/lookup", () => {
  async function scanned(customerId?: string) {
    const m = customerId ? undefined : await makeMember();
    const [vehicle] = await pg.db
      .insert(s.vehicle)
      .values({ ownerCustomerId: customerId ?? m!.customerId, plate: "VBB 2", sizeClass: "M", isStock: false })
      .returning();
    const [bay] = await pg.db.select().from(s.bay).where(eq(s.bay.branchId, branchId)).limit(1);
    const token = String(++n).padStart(43, "q");
    const timeRange = `[${myt(`${TODAY} 17:00`)},${myt(`${TODAY} 17:30`)})`;
    await pg.db.insert(s.booking).values({
      code: `S${uuid().slice(-8)}`,
      branchId,
      bayId: bay!.id,
      timeRange,
      customerId: customerId ?? m!.customerId,
      vehicleId: vehicle!.id,
      kind: "service",
      status: "confirmed",
      sizeClass: "M",
      depositRequiredSen: 0,
      source: "staff",
      createdByLoginId: uuid(),
      qrTokenHash: sha256(token),
    });
    return token;
  }

  it("says why a scanned QR is refused: another Branch's Booking, or the actor's own", async () => {
    const elsewhere = await t.post("admin", "/api/admin/checkin/lookup", {
      cookie: staff.otherDesk,
      body: { branchId: otherBranchId, qrToken: await scanned() },
    });
    expect(elsewhere.status).toBe(403);
    expect(await problemOf(elsewhere)).toMatchObject({ type: "/problems/forbidden", refusal: "other-branch" });

    const mine = await t.post("admin", "/api/admin/checkin/lookup", {
      cookie: ownDesk.cookie,
      body: { branchId, qrToken: await scanned(ownDesk.customerId) },
    });
    expect(mine.status).toBe(403);
    expect(await problemOf(mine)).toMatchObject({ type: "/problems/forbidden", refusal: "own-customer" });
  });

  it("gives a role that can't check in the plain refusal, without a reason", async () => {
    const qrToken = await scanned();
    for (const cookie of [staff.detailer, staff.sales]) {
      const res = await t.post("admin", "/api/admin/checkin/lookup", { cookie, body: { branchId, qrToken } });
      expect(res.status).toBe(403);
      const body = await problemOf(res);
      expect(body.type).toBe("/problems/forbidden");
      expect(body).not.toHaveProperty("refusal");
    }
  });
});
