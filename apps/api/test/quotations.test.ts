import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { dueJobs } from "../src/bootstrap.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { authApp, DAY, inbox, makeStaff, overHttp, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeVehicle } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg, {}, (d) => ({
  storage: bucket.storage,
  runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage })),
}));

let companyId: string;
const branch = { cheras: "", kd: "", okr: "", race: "" };
let PPF: string;
let WASH: string;
let INSPECTION: string;
let n = 0;

async function addService(code: string, pricing: "size_class" | "quotation", bayType: "wash" | "general" | "film") {
  const [row] = await pg.db
    .insert(s.service)
    .values({
      code,
      name: { en: code },
      bayType,
      pricing,
      isAddon: false,
      isWash: bayType === "wash",
      startsCareReminder: false,
      givesWarranty: bayType === "film",
      bookableOnline: pricing === "size_class",
      sort: ++n,
    })
    .returning();
  if (pricing === "size_class") {
    await pg.db.insert(s.serviceRate).values(
      (["S", "M", "L", "XL"] as const).map((sizeClass) => ({
        serviceId: row!.id,
        sizeClass,
        priceSen: 0,
        durationMin: 30,
      })),
    );
  }
  return row!.id;
}

// open 10:00–21:00 every day
async function makeBranch(name: string, doesFilm: boolean) {
  const i = ++n;
  const [row] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `q${i}`,
      name: { en: name },
      address: { en: "Jalan Test" },
      phone: fakePhone(),
      appointmentRecommended: false,
      doesFilm,
    })
    .returning();
  const id = row!.id;
  await pg.db
    .insert(s.branchHours)
    .values([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ branchId: id, weekday, opensAt: "10:00", closesAt: "21:00" })));
  await pg.db
    .insert(s.bay)
    .values([
      { branchId: id, code: "G1", type: "general" as const, active: true },
      ...(doesFilm ? [{ branchId: id, code: "F1", type: "film" as const, active: true }] : []),
    ]);
  return id;
}

async function makeMember(phone?: string) {
  const signedIn = await signInByOtp(t, pg.db, phone);
  const vehicle = await makeVehicle(pg.db, signedIn.me.customerId!);
  return { cookie: signedIn.cookie, customerId: signedIn.me.customerId!, vehicleId: vehicle.id, phone: signedIn.phone };
}
type Member = Awaited<ReturnType<typeof makeMember>>;

const requestQuote = (m: Member, body: Record<string, unknown> = {}) =>
  t.post("club", "/api/club/quotation-requests", {
    body: { branchId: branch.cheras, vehicleId: m.vehicleId, coverage: "Full front PPF", ...body },
    cookie: m.cookie,
  });

async function requested(m: Member, body: Record<string, unknown> = {}) {
  const res = await requestQuote(m, body);
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

type StaffRole = "owner" | "front_desk" | "branch_manager" | "detailer" | "sales";
async function staffAt(role: StaffRole, branchId: string | null, over: { phone?: string } = {}) {
  const row = await makeStaff(pg.db, role, branchId, over);
  return { id: row.id, name: row.staffDisplayName!, email: row.email!, cookie: await signInStaff(t, row.email!) };
}
type Staff = Awaited<ReturnType<typeof staffAt>>;
const desk = {} as { cheras: Staff; kd: Staff };
let boss: Staff;

const LINES = [
  { description: "SunTek PPF, bonnet and bumper", priceSen: 199_900 },
  { description: "Headlights", priceSen: 33_433 },
];
const issue = (by: Staff, requestId: string, body: Record<string, unknown> = {}) =>
  t.post("admin", "/api/admin/quotations", {
    body: { requestId, lines: LINES, daysNeeded: 2, ...body },
    cookie: by.cookie,
  });

type Quote = { id: string; status: string; totalSen: number; depositSen: number; expiresAt: string; revision: number };
async function issued(m: Member, body: Record<string, unknown> = {}) {
  const requestId = await requested(m);
  const res = await issue(desk.cheras, requestId, body);
  expect(res.status).toBe(201);
  return { requestId, quote: (await res.json()) as Quote };
}

const auditOf = async (targetId: string) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string | null; branch_id: string; customer_id: string }>(
      "SELECT action, actor_login_id, branch_id, customer_id FROM audit_log WHERE target_id = $1 ORDER BY real_at, action",
      [targetId],
    )
  ).rows;

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();

const typeOf = async (res: Response) => ((await res.json()) as { type: string }).type;

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  companyId = company!.id;
  PPF = await addService("partial_ppf", "quotation", "film");
  WASH = await addService("wash", "size_class", "wash");
  INSPECTION = await addService("inspection_visit", "size_class", "general");
  await pg.db.insert(s.bookingTermsVersion).values({
    version: 1,
    body: { en: "Terms" },
    depositRule: { refundBeforeCutoff: true },
    publishedAt: new Date("2026-06-01T01:00:00Z"),
  });
  branch.cheras = await makeBranch("Cheras", true);
  branch.kd = await makeBranch("Kota Damansara", true);
  branch.okr = await makeBranch("Old Klang Road", false);
  desk.cheras = await staffAt("front_desk", branch.cheras);
  desk.kd = await staffAt("front_desk", branch.kd);
  // three Film Bays, so races don't collide with the other tests
  branch.race = await makeBranch("Race", true);
  await pg.db
    .insert(s.bay)
    .values(["F2", "F3"].map((code) => ({ branchId: branch.race, code, type: "film" as const, active: true })));
  await pg.db
    .insert(s.branchService)
    .values([branch.cheras, branch.kd, branch.race].map((branchId) => ({ branchId, serviceId: PPF })));
  boss = await staffAt("owner", null);
});

// moving the clock idles out admin sessions, so each test signs in afresh
beforeEach(async () => {
  for (const staff of [desk.cheras, desk.kd, boss]) staff.cookie = await signInStaff(t, staff.email);
});

describe("POST /api/club/quotation-requests", () => {
  it("asks for a Quotation for the Customer's own Vehicle at a Branch that does film", async () => {
    const m = await makeMember();
    const res = await requestQuote(m);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    expect(body).toEqual({
      id: expect.any(String),
      status: "open",
      branchId: branch.cheras,
      vehicleId: m.vehicleId,
      coverage: "Full front PPF",
      service: null,
      createdAt: expect.any(String),
      quotation: null,
    });
    const [row] = await pg.db.select().from(s.quotationRequest).where(eq(s.quotationRequest.id, body.id));
    expect(row).toMatchObject({ customerId: m.customerId, status: "open", serviceId: null });
    expect((await requestQuote(m, { branchId: branch.kd })).status).toBe(201);
  });

  it("stamps when it was asked on the Demo Clock, not on real time", async () => {
    const m = await makeMember();
    const clockOffsetMs = -13 * DAY;
    await pg.db
      .insert(s.demoState)
      .values({ id: 1, clockOffsetMs })
      .onConflictDoUpdate({ target: s.demoState.id, set: { clockOffsetMs } });
    try {
      const res = await requestQuote(m);
      expect(res.status).toBe(201);
      const { createdAt } = (await res.json()) as { createdAt: string };
      expect(Date.parse(createdAt)).toBe(t.now().getTime() + clockOffsetMs);
    } finally {
      await pg.db.update(s.demoState).set({ clockOffsetMs: 0 });
    }
  });

  it("names the quotation-priced Service it's for, and Staff see it on the request", async () => {
    const m = await makeMember();
    const res = await requestQuote(m, { serviceId: PPF, coverage: "Bonnet and bumper" });
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; coverage: string; service: unknown };
    const ppf = { id: PPF, code: "partial_ppf", name: { en: "partial_ppf" } };
    expect(made).toMatchObject({ coverage: "Bonnet and bumper", service: ppf });

    const mine = await t.get("club", "/api/club/quotation-requests", { cookie: m.cookie });
    const { requests } = (await mine.json()) as { requests: { id: string; service: unknown }[] };
    expect(requests.find((r) => r.id === made.id)?.service).toEqual(ppf);
    const staffSee = (await (await inboxOf(desk.cheras, branch.cheras)).json()) as Inbox;
    expect(staffSee.requests.find((r) => r.id === made.id)).toMatchObject({
      coverage: "Bonnet and bumper",
      service: ppf,
    });
  });

  it("refuses a Service that isn't priced by Quotation, isn't there, or isn't offered at the Branch", async () => {
    const m = await makeMember();
    const quiet = await makeBranch("No PPF", true);
    for (const body of [{ serviceId: WASH }, { serviceId: crypto.randomUUID() }, { serviceId: PPF, branchId: quiet }]) {
      const res = await requestQuote(m, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(await typeOf(res)).toBe("/problems/service-not-offered");
    }
    expect((await requestQuote(m, { serviceId: "ppf" })).status).toBe(400);
    expect(
      await pg.db.select().from(s.quotationRequest).where(eq(s.quotationRequest.customerId, m.customerId)),
    ).toEqual([]);
  });

  it("refuses Old Klang Road, which has no Film Bay", async () => {
    const m = await makeMember();
    const res = await requestQuote(m, { branchId: branch.okr });
    expect(res.status).toBe(422);
    expect(await typeOf(res)).toBe("/problems/no-film-here");
  });

  it("lets the owner ask and accept while someone else's claim on the plate is held, and refuses the claimant", async () => {
    const [owner, claimant] = await Promise.all([makeMember(), makeMember()]);
    await pg.db.insert(s.ownershipTransfer).values({
      vehicleId: owner.vehicleId,
      fromCustomerId: owner.customerId,
      toCustomerId: claimant.customerId,
      status: "held",
    });
    const { quote } = await issued(owner);
    const offered = (await (await startsOn(owner, quote.id, "2026-12-29")).json()) as { starts: { start: string }[] };
    expect((await accept(owner, quote.id, offered.starts[0]!.start)).status).toBe(201);

    const res = await requestQuote(claimant, { vehicleId: owner.vehicleId });
    expect(res.status).toBe(409);
    expect(await typeOf(res)).toBe("/problems/vehicle-held");
  });

  it("treats someone else's Vehicle like a missing one", async () => {
    const [mine, theirs] = await Promise.all([makeMember(), makeMember()]);
    for (const vehicleId of [theirs.vehicleId, crypto.randomUUID()]) {
      const res = await requestQuote(mine, { vehicleId });
      expect(res.status).toBe(404);
      expect(await typeOf(res)).toBe("/problems/not-found");
    }
    expect((await requestQuote(mine, { branchId: crypto.randomUUID() })).status).toBe(404);
  });
});

describe("photos on a Quotation Request", () => {
  const photoFile = () =>
    sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#36c" } })
      .jpeg()
      .toBuffer();
  const ask = (cookie: string, ownerId: string, bytes: number) =>
    t.post("club", "/api/club/uploads", {
      body: { purpose: "quotation_request", ownerId, contentType: "image/jpeg", bytes },
      cookie,
    });

  it("go up through the upload flow, cleaned, and the Branch's staff can see them", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    const file = await photoFile();
    const asked = await ask(m.cookie, requestId, file.length);
    expect(asked.status).toBe(201);
    const presigned = (await asked.json()) as { uploadId: string; url: string; fields: Record<string, string> };
    expect((await postToBucket(presigned, file)).status).toBe(204);
    const done = await t.post("club", `/api/club/uploads/${presigned.uploadId}/complete`, { cookie: m.cookie });
    expect(done.status).toBe(201);
    const photo = (await done.json()) as { id: string };
    expect(photo).toEqual({
      id: expect.any(String),
      purpose: "quotation_request",
      ownerId: requestId,
      width: 1600,
      height: 800,
    });

    expect((await t.get("club", `/api/club/photos/${photo.id}/link`, { cookie: m.cookie })).status).toBe(200);
    const staffLink = await t.get("admin", `/api/admin/photos/${photo.id}/link`, { cookie: desk.cheras.cookie });
    expect(staffLink.status).toBe(200);
    expect((await t.get("admin", `/api/admin/photos/${photo.id}/link`, { cookie: desk.kd.cookie })).status).toBe(403);
    const listed = await t.get("admin", `/api/admin/quotation-requests?branchId=${branch.cheras}`, {
      cookie: desk.cheras.cookie,
    });
    const { requests } = (await listed.json()) as { requests: { id: string; photoIds: string[] }[] };
    expect(requests.find((r) => r.id === requestId)?.photoIds).toEqual([photo.id]);
    const other = await makeMember();
    expect((await t.get("club", `/api/club/photos/${photo.id}/link`, { cookie: other.cookie })).status).toBe(403);
  });

  it("can only be added by the Customer who asked", async () => {
    const [mine, theirs] = await Promise.all([makeMember(), makeMember()]);
    const requestId = await requested(theirs);
    for (const ownerId of [requestId, crypto.randomUUID()]) {
      expect((await ask(mine.cookie, ownerId, 1000)).status).toBe(403);
    }
    // staff answer requests, they don't add the Customer's photos
    const staffAsk = await t.post("admin", "/api/admin/uploads", {
      body: { purpose: "quotation_request", ownerId: requestId, contentType: "image/jpeg", bytes: 1000 },
      cookie: desk.cheras.cookie,
    });
    expect(staffAsk.status).toBe(400);
    const jobPhoto = await t.post("club", "/api/club/uploads", {
      body: { purpose: "job_before", ownerId: requestId, contentType: "image/jpeg", bytes: 1000 },
      cookie: mine.cookie,
    });
    expect(jobPhoto.status).toBe(400);
  });

  it("can't be added once the request is closed", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const file = await photoFile();
    const asked = await ask(m.cookie, requestId, file.length);
    expect(asked.status).toBe(201);
    const presigned = (await asked.json()) as { uploadId: string; url: string; fields: Record<string, string> };
    expect((await postToBucket(presigned, file)).status).toBe(204);
    expect((await decline(m, quote.id)).status).toBe(200);

    const done = await t.post("club", `/api/club/uploads/${presigned.uploadId}/complete`, { cookie: m.cookie });
    expect(done.status).toBe(409);
    expect(await typeOf(done)).toBe("/problems/request-closed");
    const late = await ask(m.cookie, requestId, file.length);
    expect(late.status).toBe(409);
    expect(await typeOf(late)).toBe("/problems/request-closed");
    expect(await pg.db.select().from(s.photo).where(eq(s.photo.ownerId, requestId))).toEqual([]);
  });
});

describe("POST /api/admin/quotations", () => {
  it("sends a Quotation: lines, a total the server adds up, the days needed and a 14-day expiry", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    const res = await issue(desk.cheras, requestId, {
      lines: [{ ...LINES[0], serviceId: PPF }, LINES[1]],
    });
    expect(res.status).toBe(201);
    const quote = (await res.json()) as Quote;
    expect(quote).toEqual({
      id: expect.any(String),
      requestId,
      branchId: branch.cheras,
      revision: 1,
      replacesQuotationId: null,
      status: "issued",
      lines: [
        { id: expect.any(String), description: { en: LINES[0]!.description }, serviceId: PPF, priceSen: 199_900 },
        { id: expect.any(String), description: { en: LINES[1]!.description }, serviceId: null, priceSen: 33_433 },
      ],
      totalSen: 233_333,
      // 30% of RM2,333.33, to the sen
      depositSen: 70_000,
      daysNeeded: 2,
      expiresAt: new Date(t.now().getTime() + 14 * DAY).toISOString(),
      issuedBy: { displayName: desk.cheras.name },
      bookingId: null,
    });

    const [row] = await pg.db.select().from(s.quotation).where(eq(s.quotation.id, quote.id));
    expect(row).toMatchObject({ issuedByLoginId: desk.cheras.id, totalSen: 233_333 });
    const [request] = await pg.db.select().from(s.quotationRequest).where(eq(s.quotationRequest.id, requestId));
    expect(request!.status).toBe("quoted");
    expect(await auditOf(quote.id)).toEqual([
      {
        action: "quotation.issue",
        actor_login_id: desk.cheras.id,
        branch_id: branch.cheras,
        customer_id: m.customerId,
      },
    ]);
  });

  it("takes no total from the client, and only one open Quotation per request", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    for (const extra of [{ totalSen: 1 }, { depositSen: 1 }, { lines: [] }, { daysNeeded: 0 }]) {
      expect((await issue(desk.cheras, requestId, extra)).status, JSON.stringify(extra)).toBe(400);
    }
    const badLine = await issue(desk.cheras, requestId, { lines: [{ description: "x", priceSen: -1 }] });
    expect(badLine.status).toBe(400);
    const notFilm = await issue(desk.cheras, requestId, { lines: [{ ...LINES[0], serviceId: WASH }] });
    expect(notFilm.status).toBe(422);
    expect((await issue(desk.cheras, requestId)).status).toBe(201);
    const again = await issue(desk.cheras, requestId);
    expect(again.status).toBe(409);
    expect(await pg.db.select().from(s.quotation).where(eq(s.quotation.requestId, requestId))).toHaveLength(1);
  });
});

const staffRead = (by: Staff, id: string) => t.get("admin", `/api/admin/quotations/${id}`, { cookie: by.cookie });

describe("GET /api/admin/quotations/{id}", () => {
  it("gives staff the Quotation with its lines, to revise from", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const res = await staffRead(desk.cheras, quote.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(
      await (await t.get("club", `/api/club/quotations/${quote.id}`, { cookie: m.cookie })).json(),
    );
    expect(await (await staffRead(desk.cheras, quote.id)).json()).toMatchObject({
      lines: [{ description: { en: LINES[0]!.description } }, { description: { en: LINES[1]!.description } }],
    });
  });
});

const revise = (by: Staff, id: string, body: Record<string, unknown> = {}) =>
  t.post("admin", `/api/admin/quotations/${id}/revise`, {
    body: { lines: [{ description: "Full front PPF", priceSen: 250_000 }], daysNeeded: 3, ...body },
    cookie: by.cookie,
  });

describe("POST /api/admin/quotations/{id}/revise", () => {
  it("replaces the Quotation with a new revision and a fresh 14-day expiry", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    t.advance(DAY);
    const manager = await staffAt("branch_manager", branch.cheras);
    const res = await revise(manager, quote.id);
    expect(res.status).toBe(201);
    const next = (await res.json()) as Quote;
    expect(next).toMatchObject({
      requestId,
      revision: 2,
      replacesQuotationId: quote.id,
      status: "issued",
      totalSen: 250_000,
      depositSen: 75_000,
      daysNeeded: 3,
      expiresAt: new Date(t.now().getTime() + 14 * DAY).toISOString(),
      issuedBy: { displayName: manager.name },
    });
    const [old] = await pg.db.select().from(s.quotation).where(eq(s.quotation.id, quote.id));
    expect(old!.status).toBe("replaced");
    expect(await auditOf(next.id)).toMatchObject([{ action: "quotation.issue", actor_login_id: manager.id }]);

    // only the newest one can be revised
    expect((await revise(manager, quote.id)).status).toBe(409);
    expect((await revise(manager, next.id)).status).toBe(201);
  });

  it("keeps a line's Service and every language of its description", async () => {
    const m = await makeMember();
    const translated = {
      description: { en: "Full Car PPF", ms: "PPF Seluruh Kereta", "zh-CN": "全车 PPF" },
      serviceId: PPF,
      priceSen: 299_900,
    };
    const { quote } = await issued(m, { lines: [translated] });
    const res = await revise(desk.cheras, quote.id, { lines: [translated, LINES[1]], daysNeeded: 3 });
    expect(res.status).toBe(201);
    const next = (await res.json()) as { id: string };
    const lines = ((await (await staffRead(desk.cheras, next.id)).json()) as { lines: unknown[] }).lines;
    expect(lines).toMatchObject([
      { description: translated.description, serviceId: PPF, priceSen: 299_900 },
      { description: { en: "Headlights" }, serviceId: null, priceSen: 33_433 },
    ]);
  });
});

describe("POST /api/admin/quotation-requests/{id}/inspection-visit", () => {
  const visit = (by: Staff, requestId: string, start: string) =>
    t.post("admin", `/api/admin/quotation-requests/${requestId}/inspection-visit`, {
      body: { start },
      cookie: by.cookie,
    });

  it("books a free 30-minute visit with no Deposit, confirmed at once, and the Quotation follows", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    const res = await visit(desk.cheras, requestId, myt("2026-12-14 11:00"));
    expect(res.status).toBe(201);
    const booked = (await res.json()) as { id: string; code: string };
    expect(booked).toEqual({
      id: expect.any(String),
      code: expect.any(String),
      kind: "inspection_visit",
      status: "confirmed",
      branchId: branch.cheras,
      bay: { id: expect.any(String), code: "G1", type: "general" },
      start: myt("2026-12-14 11:00"),
      readyAt: myt("2026-12-14 11:30"),
    });

    const [row] = await pg.db.select().from(s.booking).where(eq(s.booking.id, booked.id));
    expect(row).toMatchObject({
      customerId: m.customerId,
      vehicleId: m.vehicleId,
      depositRequiredSen: 0,
      holdExpiresAt: null,
      source: "staff",
      createdByLoginId: desk.cheras.id,
      termsVersionId: null,
    });
    const lines = await pg.db.select().from(s.bookingLine).where(eq(s.bookingLine.bookingId, booked.id));
    expect(lines).toMatchObject([{ serviceId: INSPECTION, priceSen: 0, durationMin: 30 }]);
    expect(await pg.db.select().from(s.bayClaim).where(eq(s.bayClaim.bookingId, booked.id))).toHaveLength(1);
    expect(await pg.db.select().from(s.payment).where(eq(s.payment.bookingId, booked.id))).toEqual([]);
    const [request] = await pg.db.select().from(s.quotationRequest).where(eq(s.quotationRequest.id, requestId));
    expect(request!.status).toBe("inspection_booked");
    expect(await auditOf(booked.id)).toMatchObject([{ action: "booking.create", actor_login_id: desk.cheras.id }]);
    const [msg] = await inbox(pg.db, m.phone);
    expect(msg).toMatchObject({ event: "booking.confirmed", toCustomerId: m.customerId });
    expect(msg!.body).toContain(booked.code);

    expect((await visit(desk.cheras, requestId, myt("2026-12-14 12:00"))).status).toBe(409);
    expect((await issue(desk.cheras, requestId)).status).toBe(201);
  });

  it("takes only a start on the grid inside opening hours, at least 2 hours ahead", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    // a quarter of an hour on, 10:00 is less than 2 hours away
    t.advance(15 * 60_000);
    const today = new Date(t.now().getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    const tooSoon = myt(`${today} 10:00`);
    for (const start of [myt("2026-12-14 11:10"), myt("2026-12-14 21:00"), myt("2026-12-11 11:00"), tooSoon]) {
      const res = await visit(desk.cheras, requestId, start);
      expect(res.status, start).toBe(422);
      expect(await typeOf(res)).toBe("/problems/start-not-offered");
    }
    expect((await visit(desk.cheras, requestId, myt(`${today} 10:30`))).status).toBe(201);
  });

  it("books another visit after a no-show or a cancel, until the Quotation is sent", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    const book = async (start: string) => {
      const res = await visit(desk.cheras, requestId, myt(start));
      expect(res.status, start).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };
    const setStatus = (id: string, status: "no_show" | "cancelled") =>
      pg.db.update(s.booking).set({ status }).where(eq(s.booking.id, id));

    const first = await book("2026-12-15 11:00");
    expect((await visit(desk.cheras, requestId, myt("2026-12-15 12:00"))).status).toBe(409);
    await setStatus(first, "no_show");
    const second = await book("2026-12-15 12:00");
    expect((await visit(desk.cheras, requestId, myt("2026-12-15 13:00"))).status).toBe(409);
    await setStatus(second, "cancelled");
    const third = await book("2026-12-15 13:00");
    expect((await requestRow(requestId)).status).toBe("inspection_booked");

    expect((await issue(desk.cheras, requestId)).status).toBe(201);
    await setStatus(third, "cancelled");
    expect((await visit(desk.cheras, requestId, myt("2026-12-15 14:00"))).status).toBe(409);
  });
});

describe("GET /api/admin/quotation-requests/{id}/inspection-visit/availability", () => {
  const startsFor = (by: Staff, requestId: string, date: string) =>
    t.get("admin", `/api/admin/quotation-requests/${requestId}/inspection-visit/availability?date=${date}`, {
      cookie: by.cookie,
    });
  const visit = (by: Staff, requestId: string, start: string) =>
    t.post("admin", `/api/admin/quotation-requests/${requestId}/inspection-visit`, {
      body: { start },
      cookie: by.cookie,
    });
  type Starts = { date: string; hours: unknown; starts: { start: string; readyAt: string }[] };

  it("offers the 30-minute starts a visit would be booked at, dropping times no Bay is free", async () => {
    const m = await makeMember();
    const [first, second, asking] = [
      await requested(m, { branchId: branch.kd }),
      await requested(m, { branchId: branch.kd }),
      await requested(m, { branchId: branch.kd }),
    ];
    expect((await visit(desk.kd, first!, myt("2026-12-16 11:00"))).status).toBe(201);
    expect((await visit(desk.kd, second!, myt("2026-12-16 11:00"))).status).toBe(201);

    const res = await startsFor(desk.kd, asking!, "2026-12-16");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Starts;
    expect(body.date).toBe("2026-12-16");
    expect(body.hours).toEqual({ opensAt: myt("2026-12-16 10:00"), closesAt: myt("2026-12-16 21:00") });
    expect(body.starts[0]).toEqual({ start: myt("2026-12-16 10:00"), readyAt: myt("2026-12-16 10:30") });
    expect(body.starts.at(-1)).toEqual({ start: myt("2026-12-16 20:30"), readyAt: myt("2026-12-16 21:00") });
    expect(body.starts.map((s) => s.start)).not.toContain(myt("2026-12-16 11:00"));
    expect(body.starts).toHaveLength(21);
    // a start it offers is one the server will book
    expect((await visit(desk.kd, asking!, body.starts[0]!.start)).status).toBe(201);
  });

  it("offers nothing too soon, and nothing on a closed day", async () => {
    const m = await makeMember();
    const requestId = await requested(m, { branchId: branch.kd });
    const day = new Date(t.now().getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    const today = (await (await startsFor(desk.kd, requestId, day)).json()) as Starts;
    // visits need 2 hours' notice, on the half hour
    const earliest = t.now().getTime() + 2 * 3_600_000;
    const first = Date.parse(today.starts[0]!.start);
    expect(first).toBeGreaterThanOrEqual(earliest);
    expect(first - 30 * 60_000).toBeLessThan(earliest);

    await pg.db
      .insert(s.closedDate)
      .values({ branchId: branch.kd, date: "2026-12-29", kind: "branch", reason: { en: "Stocktake" } });
    const closed = (await (await startsFor(desk.kd, requestId, "2026-12-29")).json()) as Starts;
    expect(closed).toMatchObject({ hours: null, starts: [] });
  });

  it("is refused like the booking itself", async () => {
    const m = await makeMember();
    const requestId = await requested(m);
    const res = await startsFor(desk.kd, requestId, "2026-12-16");
    expect(res.status).toBe(404);
    const detailer = await staffAt("detailer", branch.cheras);
    expect((await startsFor(detailer, requestId, "2026-12-16")).status).toBe(403);
    const fromClub = `/api/admin/quotation-requests/${requestId}/inspection-visit/availability?date=2026-12-16`;
    expect((await t.get("club", fromClub, { cookie: m.cookie })).status).toBe(403);
    expect((await startsFor(desk.cheras, requestId, "16-12-2026")).status).toBe(400);
  });
});

const quoteOf = (m: Member, id: string) => t.get("club", `/api/club/quotations/${id}`, { cookie: m.cookie });
const startsOn = (m: Member, id: string, date: string) =>
  t.get("club", `/api/club/quotations/${id}/availability?date=${date}`, { cookie: m.cookie });
const accept = (m: Member, id: string, start: string, extra: Record<string, unknown> = { acceptTermsVersion: 1 }) =>
  t.post("club", `/api/club/quotations/${id}/accept`, { body: { start, ...extra }, cookie: m.cookie });
const decline = (m: Member, id: string) => t.post("club", `/api/club/quotations/${id}/decline`, { cookie: m.cookie });
const simulate = (m: Member, checkoutId: string, outcome: "success" | "failure") =>
  t.post("club", `/api/club/checkouts/${checkoutId}/simulate`, { body: { method: "fpx", outcome }, cookie: m.cookie });
const quotationRow = async (id: string) => (await pg.db.select().from(s.quotation).where(eq(s.quotation.id, id)))[0]!;
const requestRow = async (id: string) =>
  (await pg.db.select().from(s.quotationRequest).where(eq(s.quotationRequest.id, id)))[0]!;

type Held = { id: string; status: string; checkoutId: string; holdExpiresAt: string; depositSen: number };

describe("accepting a Quotation", () => {
  it("shows the Customer their Quotation with the 30% Deposit", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const res = await quoteOf(m, quote.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: quote.id, status: "issued", totalSen: 233_333, depositSen: 70_000 });
  });

  it("offers starts where the Film Bay is free for all the days needed, nights included", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const res = await startsOn(m, quote.id, "2026-12-14");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { starts: { start: string; readyAt: string }[] };
    expect(body).toMatchObject({
      date: "2026-12-14",
      daysNeeded: 2,
      totalSen: 233_333,
      depositSen: 70_000,
      holdMinutes: 15,
    });
    // two days of 10:00–21:00
    expect(body.starts[0]).toEqual({ start: myt("2026-12-14 10:00"), readyAt: myt("2026-12-15 21:00") });
    expect(body.starts).toContainEqual({ start: myt("2026-12-14 15:00"), readyAt: myt("2026-12-16 15:00") });
  });

  it("counts each day by its own opening hours, skipping closed dates", async () => {
    const varied = await makeBranch("Varied", true);
    const closesAt = (weekday: number, time: string) =>
      pg.db
        .update(s.branchHours)
        .set({ closesAt: time })
        .where(and(eq(s.branchHours.branchId, varied), eq(s.branchHours.weekday, weekday)));
    // Mon 10–21, Tue 10–14, Wed 10–18
    await closesAt(2, "14:00");
    await closesAt(3, "18:00");
    await pg.db
      .insert(s.closedDate)
      .values({ branchId: varied, date: "2026-12-22", kind: "branch", reason: { en: "Stocktake" } });
    const m = await makeMember();
    const requestId = await requested(m, { branchId: varied });
    const quote = (await (await issue(boss, requestId)).json()) as Quote;

    const firstOn = async (date: string) =>
      ((await (await startsOn(m, quote.id, date)).json()) as { starts: { start: string; readyAt: string }[] })
        .starts[0];
    expect(await firstOn("2026-12-14")).toEqual({ start: myt("2026-12-14 10:00"), readyAt: myt("2026-12-15 14:00") });
    // Tuesday the 22nd is closed, so Monday and Wednesday
    expect(await firstOn("2026-12-21")).toEqual({ start: myt("2026-12-21 10:00"), readyAt: myt("2026-12-23 18:00") });
  });

  it("holds the Film Bay for 15 minutes, takes 30% on the mock payment page, then marks it accepted", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const res = await accept(m, quote.id, myt("2026-12-17 10:00"));
    expect(res.status).toBe(201);
    const held = (await res.json()) as Held;
    expect(held).toMatchObject({
      kind: "quotation_work",
      status: "tentative",
      branchId: branch.cheras,
      vehicleId: m.vehicleId,
      bay: { code: "F1", type: "film" },
      start: myt("2026-12-17 10:00"),
      readyAt: myt("2026-12-18 21:00"),
      holdExpiresAt: new Date(t.now().getTime() + 15 * 60_000).toISOString(),
      totalSen: 233_333,
      depositSen: 70_000,
      termsVersion: 1,
    });

    const [booked] = await pg.db.select().from(s.booking).where(eq(s.booking.id, held.id));
    expect(booked).toMatchObject({ quotationId: quote.id, depositRequiredSen: 70_000, source: "online" });
    const quoteLines = await pg.db.select().from(s.quotationLine).where(eq(s.quotationLine.quotationId, quote.id));
    const lines = await pg.db.select().from(s.bookingLine).where(eq(s.bookingLine.bookingId, held.id));
    expect(lines.map((l) => [l.quotationLineId, l.priceSen]).sort()).toEqual(
      quoteLines.map((l) => [l.id, l.priceSen]).sort(),
    );
    expect(lines.reduce((sum, l) => sum + l.durationMin, 0)).toBe(2 * 11 * 60);

    const checkout = await t.get("club", `/api/club/checkouts/${held.checkoutId}`, { cookie: m.cookie });
    // so the payment page can lead back to the Quotation
    expect(await checkout.json()).toMatchObject({
      purpose: "deposit",
      amountSen: 70_000,
      secondsLeft: 900,
      quotationRequestId: requestId,
    });
    expect((await quotationRow(quote.id)).status).toBe("issued");

    expect((await simulate(m, held.checkoutId, "success")).status).toBe(200);
    const [confirmed] = await pg.db.select().from(s.booking).where(eq(s.booking.id, held.id));
    expect(confirmed!.status).toBe("confirmed");
    expect(await pg.db.select().from(s.payment).where(eq(s.payment.bookingId, held.id))).toMatchObject([
      { kind: "deposit", amountSen: 70_000 },
    ]);
    expect((await quotationRow(quote.id)).status).toBe("accepted");
    expect((await requestRow(requestId)).status).toBe("closed");
    expect(await auditOf(quote.id)).toContainEqual({
      action: "quotation.accept",
      actor_login_id: expect.any(String),
      branch_id: branch.cheras,
      customer_id: m.customerId,
    });
    expect(await (await quoteOf(m, quote.id)).json()).toMatchObject({ status: "accepted", bookingId: held.id });
    const inbox = (await (await inboxOf(desk.cheras, branch.cheras)).json()) as {
      requests: { id: string; booking: unknown }[];
    };
    expect(inbox.requests.find((r) => r.id === requestId)?.booking).toEqual({ id: held.id, code: booked!.code });
    expect((await accept(m, quote.id, myt("2026-12-21 10:00"))).status).toBe(409);
  });

  it("stays open when the Deposit fails, keeping the hold so the Customer can pay again", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const first = (await (await accept(m, quote.id, myt("2026-12-22 10:00"))).json()) as Held;
    // one hold at a time
    expect((await accept(m, quote.id, myt("2026-12-24 10:00"))).status).toBe(409);
    await simulate(m, first.checkoutId, "failure");
    expect((await quotationRow(quote.id)).status).toBe("issued");
    // the declined payment kept the hold, so it's still the one to pay
    expect((await accept(m, quote.id, myt("2026-12-24 10:00"))).status).toBe(409);
    expect((await simulate(m, first.checkoutId, "success")).status).toBe(200);
    expect((await quotationRow(quote.id)).status).toBe("accepted");
  });

  it("asks for the current Booking Terms and a start that's offered", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const noTerms = await accept(m, quote.id, myt("2026-12-26 10:00"), {});
    expect(noTerms.status).toBe(422);
    expect(await typeOf(noTerms)).toBe("/problems/terms-not-accepted");
    for (const start of [myt("2026-12-26 10:10"), myt("2026-12-12 09:00"), myt("2027-02-01 10:00")]) {
      const res = await accept(m, quote.id, start);
      expect(res.status, start).toBe(422);
      expect(await typeOf(res)).toBe("/problems/start-not-offered");
    }
  });
});

describe("declining a Quotation", () => {
  it("closes it for good, and audits it", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const res = await decline(m, quote.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: quote.id, status: "declined" });
    expect((await requestRow(requestId)).status).toBe("closed");
    expect(await auditOf(quote.id)).toContainEqual({
      action: "quotation.decline",
      actor_login_id: expect.any(String),
      branch_id: branch.cheras,
      customer_id: m.customerId,
    });

    const late = await accept(m, quote.id, myt("2026-12-28 10:00"));
    expect(late.status).toBe(409);
    expect(await typeOf(late)).toBe("/problems/quotation-closed");
    expect((await decline(m, quote.id)).status).toBe(409);
    expect((await revise(desk.cheras, quote.id)).status).toBe(409);
  });
});

const inboxOf = (by: Staff, branchId: string) =>
  t.get("admin", `/api/admin/quotation-requests?branchId=${branchId}`, { cookie: by.cookie });
type Inbox = { requests: { id: string; customer: { phone: string }; photoIds: string[]; quotation: unknown }[] };

describe("GET /api/admin/quotation-requests", () => {
  it("lists the Branch's requests with the full phone, photos and the latest Quotation", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const res = await inboxOf(desk.cheras, branch.cheras);
    expect(res.status).toBe(200);
    const { requests } = (await res.json()) as Inbox;
    expect(requests.find((r) => r.id === requestId)).toEqual({
      id: requestId,
      status: "quoted",
      branchId: branch.cheras,
      coverage: "Full front PPF",
      service: null,
      createdAt: expect.any(String),
      customer: { id: m.customerId, name: expect.any(String), phone: m.phone },
      vehicle: { id: m.vehicleId, plate: "WXY 1234", make: null, model: null, sizeClass: "M" },
      photoIds: [],
      quotation: { id: quote.id, revision: 1, status: "issued", totalSen: 233_333, expiresAt: quote.expiresAt },
      booking: null,
    });
    const kd = (await (await inboxOf(desk.kd, branch.kd)).json()) as Inbox;
    expect(kd.requests.map((r) => r.id)).not.toContain(requestId);
  });
});

describe("the Customer's own requests", () => {
  it("lists them newest first, each with its latest Quotation", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const waiting = await requested(m, { branchId: branch.kd });
    const res = await t.get("club", "/api/club/quotation-requests", { cookie: m.cookie });
    expect(res.status).toBe(200);
    const { requests } = (await res.json()) as { requests: { id: string; quotation: { id: string } | null }[] };
    expect(requests.map((r) => [r.id, r.quotation?.id ?? null])).toEqual([
      [waiting, null],
      [requestId, quote.id],
    ]);
  });
});

describe("refusals", () => {
  const status = async (res: Response | Promise<Response>) => (await res).status;
  const visit = (by: Staff, requestId: string) =>
    t.post("admin", `/api/admin/quotation-requests/${requestId}/inspection-visit`, {
      body: { start: myt("2026-12-30 12:00") },
      cookie: by.cookie,
    });

  it("keeps staff to their own Branch, where another Branch's records look missing", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const other = await requested(m);
    const calls = [
      issue(desk.kd, other),
      revise(desk.kd, quote.id),
      visit(desk.kd, other),
      staffRead(desk.kd, quote.id),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(404);
      expect(await typeOf(res)).toBe("/problems/not-found");
    }
    expect(await status(inboxOf(desk.kd, branch.cheras))).toBe(403);
    expect((await quotationRow(quote.id)).status).toBe("issued");
    expect((await requestRow(requestId)).status).toBe("quoted");

    // the Owner works at every Branch
    const owner = await staffAt("owner", null);
    expect(await status(issue(owner, other))).toBe(201);
  });

  it("never lets anyone quote their own linked Customer, not even the Owner", async () => {
    const phone = fakePhone();
    const self = await staffAt("front_desk", branch.cheras, { phone });
    const me = await makeMember(phone);
    const { quote } = await issued(me);
    const mine = await requested(me);
    expect(await status(issue(self, mine))).toBe(403);
    expect(await status(revise(self, quote.id))).toBe(403);
    expect(await status(visit(self, mine))).toBe(403);
    expect(await status(staffRead(self, quote.id))).toBe(403);
    const { requests } = (await (await inboxOf(self, branch.cheras)).json()) as Inbox;
    expect(requests.map((r) => r.id)).not.toContain(mine);

    const ownerPhone = fakePhone();
    const owner = await staffAt("owner", null, { phone: ownerPhone });
    const ownersOwn = await requested(await makeMember(ownerPhone));
    expect(await status(issue(owner, ownersOwn))).toBe(403);
  });

  it("refuses roles without Quotations", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const other = await requested(m);
    const detailer = await staffAt("detailer", branch.cheras);
    const sales = await staffAt("sales", null);
    for (const by of [detailer, sales]) {
      expect(await status(issue(by, other))).toBe(403);
      expect(await status(revise(by, quote.id))).toBe(403);
      expect(await status(visit(by, other))).toBe(403);
      expect(await status(staffRead(by, quote.id))).toBe(403);
      expect(await status(inboxOf(by, branch.cheras))).toBe(403);
      // a role with no Quotations at all is refused before anything is looked up
      expect(await status(revise(by, crypto.randomUUID()))).toBe(403);
    }
  });

  it("serves each side only on its own site, and only to its own kind of session", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    const staffCalls = [
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, "/api/admin/quotations", { body: { requestId, lines: LINES, daysNeeded: 1 }, cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, `/api/admin/quotations/${quote.id}/revise`, { body: { lines: LINES, daysNeeded: 1 }, cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.get(site, `/api/admin/quotation-requests?branchId=${branch.cheras}`, { cookie }),
      (site: "club" | "admin", cookie?: string) => t.get(site, `/api/admin/quotations/${quote.id}`, { cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, `/api/admin/quotation-requests/${requestId}/inspection-visit`, {
          body: { start: myt("2026-12-30 12:00") },
          cookie,
        }),
    ];
    for (const call of staffCalls) {
      expect(await status(call("club", desk.cheras.cookie))).toBe(403);
      expect(await status(call("admin", m.cookie))).toBe(401);
      expect(await status(call("admin"))).toBe(401);
    }
    const memberCalls = [
      (site: "club" | "admin", cookie?: string) => t.get(site, `/api/club/quotations/${quote.id}`, { cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.get(site, `/api/club/quotations/${quote.id}/availability?date=2026-12-30`, { cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, `/api/club/quotations/${quote.id}/accept`, {
          body: { start: myt("2026-12-30 10:00"), acceptTermsVersion: 1 },
          cookie,
        }),
      (site: "club" | "admin", cookie?: string) => t.get(site, "/api/club/quotation-requests", { cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, "/api/club/uploads", {
          body: { purpose: "quotation_request", ownerId: requestId, contentType: "image/jpeg", bytes: 1000 },
          cookie,
        }),
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, `/api/club/uploads/${crypto.randomUUID()}/complete`, { cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.get(site, `/api/club/photos/${crypto.randomUUID()}/link`, { cookie }),
      (site: "club" | "admin", cookie?: string) => t.post(site, `/api/club/quotations/${quote.id}/decline`, { cookie }),
      (site: "club" | "admin", cookie?: string) =>
        t.post(site, "/api/club/quotation-requests", {
          body: { branchId: branch.cheras, vehicleId: m.vehicleId, serviceId: PPF, coverage: "x" },
          cookie,
        }),
    ];
    for (const call of memberCalls) {
      expect(await status(call("admin", m.cookie))).toBe(403);
      expect(await status(call("club", desk.cheras.cookie))).toBe(401);
      expect(await status(call("club"))).toBe(401);
    }
    expect((await quotationRow(quote.id)).status).toBe("issued");
    expect(await pg.db.select().from(s.booking).where(eq(s.booking.quotationId, quote.id))).toEqual([]);
    expect((await requestRow(requestId)).status).toBe("quoted");
  });

  it("treats another Customer's Quotation the same as a missing one", async () => {
    const [mine, theirs] = await Promise.all([makeMember(), makeMember()]);
    const { quote } = await issued(theirs);
    for (const id of [quote.id, crypto.randomUUID()]) {
      const calls = [
        quoteOf(mine, id),
        startsOn(mine, id, "2026-12-30"),
        accept(mine, id, myt("2026-12-30 10:00")),
        decline(mine, id),
      ];
      for (const res of await Promise.all(calls)) {
        expect(res.status).toBe(404);
        expect(await typeOf(res)).toBe("/problems/not-found");
      }
    }
    expect((await quotationRow(quote.id)).status).toBe("issued");
  });

  it("rejects malformed input against the shared schemas", async () => {
    const m = await makeMember();
    const { requestId, quote } = await issued(m);
    expect(await status(requestQuote(m, { coverage: "" }))).toBe(400);
    expect(await status(requestQuote(m, { priceSen: 1 }))).toBe(400);
    expect(await status(issue(desk.cheras, requestId, { lines: [{ description: "x", priceSen: 1.5 }] }))).toBe(400);
    expect(await status(revise(desk.cheras, quote.id, { totalSen: 1 }))).toBe(400);
    expect(await status(accept(m, quote.id, myt("2026-12-30 10:00"), { depositSen: 1 }))).toBe(400);
    expect(await status(accept(m, quote.id, "tomorrow"))).toBe(400);
    expect(await status(quoteOf(m, "not-a-uuid"))).toBe(400);
    expect(await status(inboxOf(desk.cheras, "not-a-uuid"))).toBe(400);
  });
});

// a day of work at the Race Branch
async function raceQuote() {
  const m = await makeMember();
  const requestId = await requested(m, { branchId: branch.race });
  const res = await issue(boss, requestId, { daysNeeded: 1 });
  expect(res.status).toBe(201);
  return { m, requestId, quote: (await res.json()) as Quote };
}
const liveBookings = async (quotationId: string) =>
  (await pg.db.select().from(s.booking).where(eq(s.booking.quotationId, quotationId))).filter(
    (b) => b.status === "tentative" || b.status === "confirmed",
  );

describe("two things at once on one Quotation", () => {
  it("holds it once when it's accepted twice", async () => {
    const { m, quote } = await raceQuote();
    const both = await Promise.all([
      accept(m, quote.id, myt("2026-12-15 10:00")),
      accept(m, quote.id, myt("2026-12-16 10:00")),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await typeOf(both.find((r) => r.status === 409)!)).toBe("/problems/quotation-closed");
    expect(await liveBookings(quote.id)).toHaveLength(1);
  });

  it("makes a revise wait for an accept that's part way through", async () => {
    const { quote } = await raceQuote();
    const accepting = await pg.owner.connect();
    try {
      await accepting.query("BEGIN");
      await accepting.query("SELECT 1 FROM quotation WHERE id = $1 FOR UPDATE", [quote.id]);
      const revising = revise(boss, quote.id);
      // until the revise is stuck behind the lock
      for (let i = 0; i < 200; i++) {
        const { rows } = await pg.owner.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
        );
        if (rows[0]!.n > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      await accepting.query(
        `INSERT INTO booking (id, code, branch_id, bay_id, time_range, customer_id, vehicle_id, kind, status, hold_expires_at,
           size_class, quotation_id, deposit_required_sen, source, created_by_login_id, qr_token_hash)
         SELECT gen_random_uuid(), 'R' || substr(md5(random()::text), 1, 8), r.branch_id, b.id, tstzrange($2, $3), r.customer_id,
           r.vehicle_id, 'quotation_work', 'tentative', $4, 'M', q.id, 1000, 'online', $5, decode(md5(random()::text), 'hex')
         FROM quotation q JOIN quotation_request r ON r.id = q.request_id
         JOIN bay b ON b.branch_id = r.branch_id AND b.code = 'F3'
         WHERE q.id = $1`,
        [
          quote.id,
          myt("2026-12-25 10:00"),
          myt("2026-12-25 21:00"),
          new Date(t.now().getTime() + 15 * 60_000),
          boss.id,
        ],
      );
      await accepting.query("COMMIT");
      const revised = await revising;
      expect(revised.status).toBe(409);
      expect(await typeOf(revised)).toBe("/problems/quotation-closed");
    } finally {
      accepting.release();
    }
    expect((await quotationRow(quote.id)).status).toBe("issued");
  });

  it("lets an accept or a revise win, never both", async () => {
    for (const day of ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]) {
      const { m, quote } = await raceQuote();
      const [accepted, revised] = await Promise.all([accept(m, quote.id, myt(`${day} 10:00`)), revise(boss, quote.id)]);
      expect([accepted.status, revised.status].sort(), day).toEqual([201, 409]);
      const outcome = [(await quotationRow(quote.id)).status, (await liveBookings(quote.id)).length];
      expect(outcome, day).toEqual(accepted.status === 201 ? ["issued", 1] : ["replaced", 0]);
    }
  });

  it("lets an accept or a decline win, never both", async () => {
    for (const day of ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]) {
      const { m, requestId, quote } = await raceQuote();
      const [accepted, declined] = await Promise.all([accept(m, quote.id, myt(`${day} 10:00`)), decline(m, quote.id)]);
      const won = accepted.status === 201;
      expect([accepted.status, declined.status], day).toEqual(won ? [201, 409] : [409, 200]);
      const outcome = [
        (await quotationRow(quote.id)).status,
        (await requestRow(requestId)).status,
        (await liveBookings(quote.id)).length,
      ];
      expect(outcome, day).toEqual(won ? ["issued", "quoted", 1] : ["declined", "closed", 0]);
    }
  });
});

// last, because it moves the clock two weeks on
describe("expiry", () => {
  const { runDue } = overHttp(t);

  it("comes 14 days after issue on the Demo Clock; run-due marks it, and it can't be accepted", async () => {
    const m = await makeMember();
    const { quote } = await issued(m);
    const other = await issued(await makeMember());
    t.advance(14 * DAY - 60_000);
    expect((await runDue()).status).toBe(200);
    expect((await quotationRow(quote.id)).status).toBe("issued");

    t.advance(60_000);
    expect(await (await quoteOf(m, quote.id)).json()).toMatchObject({ status: "expired" });
    const late = await accept(m, quote.id, myt("2027-01-04 10:00"));
    expect(late.status).toBe(409);
    expect(await typeOf(late)).toBe("/problems/quotation-expired");
    expect((await startsOn(m, quote.id, "2027-01-04")).status).toBe(409);
    expect((await decline(m, quote.id)).status).toBe(409);

    expect((await runDue()).status).toBe(200);
    expect((await quotationRow(quote.id)).status).toBe("expired");
    expect((await quotationRow(other.quote.id)).status).toBe("expired");
    expect((await accept(m, quote.id, myt("2027-01-04 10:00"))).status).toBe(409);

    // staff can still send a fresh one
    desk.cheras.cookie = await signInStaff(t, desk.cheras.email);
    const fresh = await revise(desk.cheras, quote.id);
    expect(fresh.status).toBe(201);
    expect(await fresh.json()).toMatchObject({ status: "issued", revision: 2 });
  });

  it("lets a Deposit already being paid finish after the expiry, whatever run-due does meanwhile", async () => {
    const early = await raceQuote();
    const late = await raceQuote();
    t.advance(14 * DAY - 60_000);
    const [held] = await Promise.all([accept(early.m, early.quote.id, myt("2027-01-12 10:00")), runDue()]);
    expect(held.status).toBe(201);
    expect((await quotationRow(early.quote.id)).status).toBe("issued");
    const { checkoutId } = (await held.json()) as Held;

    t.advance(60_000);
    const [tooLate] = await Promise.all([accept(late.m, late.quote.id, myt("2027-01-13 10:00")), runDue()]);
    expect(tooLate.status).toBe(409);
    expect(await typeOf(tooLate)).toBe("/problems/quotation-expired");
    expect((await quotationRow(late.quote.id)).status).toBe("expired");
    expect((await quotationRow(early.quote.id)).status).toBe("expired");
    // the hold came before the expiry; a new one can't
    const again = await accept(early.m, early.quote.id, myt("2027-01-14 10:00"));
    expect(again.status).toBe(409);
    expect(await typeOf(again)).toBe("/problems/quotation-expired");

    const [paid] = await Promise.all([simulate(early.m, checkoutId, "success"), runDue()]);
    expect(paid.status).toBe(200);
    expect((await quotationRow(early.quote.id)).status).toBe("accepted");
    expect((await requestRow(early.requestId)).status).toBe("closed");
  });
});
