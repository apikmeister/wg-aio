import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { Deps } from "../src/app.js";
import { noShowSweep } from "../src/bookings/no-shows.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { authApp, inbox, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer, makeVehicle } from "./fixtures.js";
import { pullWalkInQueue } from "../src/walk-ins/queue.js";
import { SCHEDULER_KEY } from "./support.js";

const pg = useDb();
// the clock reads Sat 12 Dec 2026, 08:00 MYT, when every Branch here opens
let deps: Deps;
const t = authApp(pg, {}, (d) => {
  deps = d;
  return { runDue: createDueRunner(pg.appPool, [noShowSweep(d)]) };
});

const TODAY = "2026-12-12";
const myt = (time: string, day = TODAY) => `${day}T${time}:00+08:00`;
const range = (from: string, to: string, day = TODAY) => `[${myt(from, day)},${myt(to, day)})`;

type Service = "wash" | "polish" | "film";
// price and minutes at Size Class M
const RATE: Record<Service, [number, number]> = { wash: [3000, 30], polish: [30000, 120], film: [100000, 240] };
const BAY_TYPE = { wash: "wash", polish: "general", film: "film" } as const;
const SERVICE = {} as Record<Service, string>;

let companyId: string;
let n = 0;
// the older Booking Terms gave a no-show's Deposit back; the current ones keep it
const TERMS = { refund: uuid(), keep: uuid() };

type Branch = { id: string; bay: Record<"W1" | "G1" | "G2" | "F1", string> };

async function makeBranch(): Promise<Branch> {
  const i = ++n;
  const [branch] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `bm${i}`,
      name: { en: `Branch ${i}` },
      address: { en: "Jalan Test" },
      phone: fakePhone(),
      appointmentRecommended: false,
      doesFilm: true,
    })
    .returning();
  const id = branch!.id;
  await pg.db
    .insert(s.branchHours)
    .values([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ branchId: id, weekday, opensAt: "08:00", closesAt: "18:00" })));
  const bays = await pg.db
    .insert(s.bay)
    .values(
      (["W1", "G1", "G2", "F1"] as const).map((code) => ({
        branchId: id,
        code,
        type: code === "W1" ? ("wash" as const) : code === "F1" ? ("film" as const) : ("general" as const),
        active: true,
      })),
    )
    .returning();
  await pg.db.insert(s.branchService).values(Object.values(SERVICE).map((serviceId) => ({ branchId: id, serviceId })));
  return { id, bay: Object.fromEntries(bays.map((b) => [b.code, b.id])) as Branch["bay"] };
}

async function signedIn(role: Parameters<typeof makeStaff>[1], branchId: string | null, customerId?: string) {
  const over = customerId
    ? { customerId, phone: (await pg.db.select().from(s.customer).where(eq(s.customer.id, customerId)))[0]!.phone }
    : {};
  const row = await makeStaff(pg.db, role, branchId, over);
  return { id: row.id, cookie: await signInStaff(t, row.email!) };
}

async function customerAndCar() {
  const customer = await makeCustomer(pg.db);
  const vehicle = await makeVehicle(pg.db, customer.id);
  return { customer, vehicle };
}

// a confirmed Booking with its Bay time claimed
async function bookingAt(
  b: Branch,
  bay: keyof Branch["bay"],
  from: string,
  to: string,
  opts: { service?: Service; deposit?: boolean; day?: string; terms?: string } = {},
) {
  const { customer, vehicle } = await customerAndCar();
  const service = opts.service ?? "polish";
  const timeRange = range(from, to, opts.day);
  const [row] = await pg.db
    .insert(s.booking)
    .values({
      code: `M${uuid().slice(-8)}`,
      branchId: b.id,
      bayId: b.bay[bay],
      timeRange,
      customerId: customer.id,
      vehicleId: vehicle.id,
      kind: "service",
      status: "confirmed",
      sizeClass: "M",
      depositRequiredSen: opts.deposit ? 10000 : 0,
      source: "staff",
      createdByLoginId: uuid(),
      qrTokenHash: Buffer.from(uuid()),
      termsVersionId: opts.terms ?? null,
    })
    .returning();
  await pg.db.insert(s.bookingLine).values({
    bookingId: row!.id,
    seq: 1,
    serviceId: SERVICE[service],
    priceSen: RATE[service][0],
    durationMin: RATE[service][1],
  });
  await pg.db.insert(s.bayClaim).values({ bayId: b.bay[bay], timeRange, bookingId: row!.id });
  if (opts.deposit) {
    await pg.db.insert(s.payment).values({
      bookingId: row!.id,
      companyId,
      branchId: b.id,
      kind: "deposit",
      channel: "online",
      method: "fpx",
      amountSen: 10000,
      status: "succeeded",
      paidAt: new Date("2026-12-10T02:00:00Z"),
      sourceKey: `test:${uuid()}`,
    });
  }
  return { ...row!, customer };
}

// a Job holding Bay time, In Progress unless asked otherwise
async function jobAt(
  b: Branch,
  bay: keyof Branch["bay"],
  from: string,
  to: string,
  opts: { step?: "checked_in" | "in_progress"; detailerId?: string; day?: string } = {},
) {
  const { customer, vehicle } = await customerAndCar();
  const occupiedRange = range(from, to, opts.day);
  const [row] = await pg.db
    .insert(s.job)
    .values({
      code: `J${uuid().slice(-8)}`,
      branchId: b.id,
      bayId: b.bay[bay],
      customerId: customer.id,
      vehicleId: vehicle.id,
      step: opts.step ?? "in_progress",
      sizeClass: "M",
      mileageKm: 30000,
      assignedDetailerId: opts.detailerId ?? null,
      occupiedRange,
    })
    .returning();
  await pg.db.insert(s.bayClaim).values({ bayId: b.bay[bay], timeRange: occupiedRange, jobId: row!.id });
  return { ...row!, customer };
}

const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;
const claimOf = async (bookingId: string) =>
  (
    await pg.owner.query<{ bay_id: string; slot: string }>(
      `SELECT bay_id, to_char(lower(time_range) AT TIME ZONE 'Asia/Kuala_Lumpur', 'HH24:MI') || '-' ||
         to_char(upper(time_range) AT TIME ZONE 'Asia/Kuala_Lumpur', 'HH24:MI') AS slot
       FROM bay_claim WHERE booking_id = $1 OR job_id = $1`,
      [bookingId],
    )
  ).rows[0];
const auditOf = async (targetId: string) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string | null; customer_id: string; after: unknown }>(
      "SELECT action, actor_login_id, customer_id, after FROM audit_log WHERE target_id = $1 ORDER BY id",
      [targetId],
    )
  ).rows;

type BoardItem = {
  id: string;
  kind: string;
  status: string;
  clash: boolean;
  detailer?: { name: string } | null;
  suggestedMove?: { bayId: string; start: string } | null;
};
type Board = {
  bays: { code: string; items: BoardItem[] }[];
  queue: { id: string; position: number; bayType: string; durationMin: number; estimatedStart: string | null }[];
};
const boardOf = async (b: Branch, cookie: string, date = TODAY) => {
  const res = await t.get("admin", `/api/admin/board?branchId=${b.id}&date=${date}`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as Board;
};
const itemOn = (board: Board, id: string) => board.bays.flatMap((bay) => bay.items).find((i) => i.id === id);

let owner: { id: string; cookie: string };
let sales: { id: string; cookie: string };
let clubCookie: string;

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
        name: { en: code },
        bayType: BAY_TYPE[code],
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
      body: { en: "Deposits come back." },
      cutoffHours: 24,
      depositRule: { refundBeforeCutoff: true, keepInsideCutoff: false, keepOnNoShow: false },
      publishedAt: new Date("2025-06-01T01:00:00Z"),
    },
    {
      id: TERMS.keep,
      version: 2,
      body: { en: "A no-show keeps the Deposit." },
      cutoffHours: 24,
      depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true },
      publishedAt: new Date("2025-12-01T01:00:00Z"),
    },
  ]);
  owner = await signedIn("owner", null);
  sales = await signedIn("sales", null);
  clubCookie = (await signInByOtp(t, pg.db)).cookie;
});

const extend = (jobId: string, cookie: string, body: unknown = { steps: 2 }) =>
  t.post("admin", `/api/admin/jobs/${jobId}/extend`, { cookie, body });

describe("POST /api/admin/jobs/{id}/extend", () => {
  it("moves the Booking in the way to a free Bay of the same type first, at the same time, and tells its Customer", async () => {
    const b = await makeBranch();
    const manager = await signedIn("branch_manager", b.id);
    const job = await jobAt(b, "G1", "08:00", "10:00");
    const next = await bookingAt(b, "G1", "10:00", "12:00");

    const res = await extend(job.id, manager.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      jobId: job.id,
      end: myt("11:00"),
      moved: [{ bookingId: next.id, bayId: b.bay.G2, bayCode: "G2" }],
      clash: null,
    });
    expect(await claimOf(job.id)).toEqual({ bay_id: b.bay.G1, slot: "08:00-11:00" });
    expect(await claimOf(next.id)).toEqual({ bay_id: b.bay.G2, slot: "10:00-12:00" });
    const [moved] = await inbox(pg.db, next.customer.phone);
    expect(moved).toMatchObject({ channel: "whatsapp", event: "booking.moved", language: "en" });
    expect(moved!.body).toContain("Bay G2");
    expect(await auditOf(next.id)).toMatchObject([
      { action: "booking.auto_move", actor_login_id: manager.id, customer_id: next.customer.id },
    ]);
    expect(await auditOf(job.id)).toMatchObject([
      { action: "job.extend", actor_login_id: manager.id, after: { end: new Date(myt("11:00")).toISOString() } },
    ]);
    const events = await pg.owner.query("SELECT kind, data FROM job_event WHERE job_id = $1 ORDER BY at, id", [job.id]);
    expect(events.rows.map((e: { data: { action?: string } }) => e.data.action ?? "extend")).toEqual([
      "auto_move",
      "extend",
    ]);
  });

  it("takes a heavier Bay when no Bay of the same type is free", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    await bookingAt(b, "G2", "09:00", "12:00");
    const next = await bookingAt(b, "G1", "10:00", "12:00");
    const res = await extend(job.id, owner.cookie);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { moved: { bayCode: string }[] }).moved).toEqual([
      { bookingId: next.id, bayId: b.bay.F1, bayCode: "F1" },
    ]);
  });

  it("with no suitable Bay free, stops at the Booking's start, flags both red and sends a delay notice", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const job = await jobAt(b, "G1", "08:00", "10:00");
    await bookingAt(b, "G2", "09:00", "13:00");
    await bookingAt(b, "F1", "09:00", "13:00", { service: "film" });
    const next = await bookingAt(b, "G1", "10:30", "12:30");

    const res = await extend(job.id, desk.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jobId: job.id, end: myt("10:30"), moved: [], clash: { bookingId: next.id } });
    expect(await claimOf(job.id)).toEqual({ bay_id: b.bay.G1, slot: "08:00-10:30" });
    expect(await claimOf(next.id)).toEqual({ bay_id: b.bay.G1, slot: "10:30-12:30" });
    const [notice] = await inbox(pg.db, next.customer.phone);
    expect(notice).toMatchObject({ channel: "whatsapp", event: "booking.delay" });
    expect(await auditOf(next.id)).toMatchObject([{ action: "booking.clash", actor_login_id: desk.id }]);

    const board = await boardOf(b, desk.cookie);
    expect(itemOn(board, job.id)?.clash).toBe(true);
    expect(itemOn(board, next.id)?.clash).toBe(true);
  });

  it("never moves another Job: it stops where that Job starts", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    await jobAt(b, "G1", "10:30", "12:00");
    const res = await extend(job.id, owner.cookie, { steps: 4 });
    expect(await res.json()).toMatchObject({ end: myt("10:30"), moved: [], clash: null });
  });

  it("lets only one of two overrunning Jobs have the last free Bay; the other clashes", async () => {
    const b = await makeBranch();
    await bookingAt(b, "W1", "08:00", "18:00", { service: "wash" });
    const first = await jobAt(b, "G1", "08:00", "10:00");
    const second = await jobAt(b, "G2", "08:00", "10:00");
    const afterFirst = await bookingAt(b, "G1", "10:00", "12:00");
    const afterSecond = await bookingAt(b, "G2", "10:00", "12:00");

    const results = await Promise.all([extend(first.id, owner.cookie), extend(second.id, owner.cookie)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const bodies = (await Promise.all(results.map((r) => r.json()))) as { moved: unknown[]; clash: unknown }[];
    expect(bodies.filter((x) => x.moved.length === 1)).toHaveLength(1);
    expect(bodies.filter((x) => x.clash !== null)).toHaveLength(1);
    const inF1 = [await claimOf(afterFirst.id), await claimOf(afterSecond.id)].filter((c) => c?.bay_id === b.bay.F1);
    expect(inF1).toHaveLength(1);
  });

  it("answers a race it keeps losing with what holds the Bay time", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    const next = await bookingAt(b, "G1", "10:00", "12:00");
    // every stretch of this Job's claim fails as if another write got there first
    await pg.owner.query(
      `CREATE OR REPLACE FUNCTION taken_first() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE exclusion_violation USING MESSAGE = 'taken first'; END $$`,
    );
    await pg.owner.query(
      `CREATE TRIGGER taken_first BEFORE UPDATE ON bay_claim FOR EACH ROW
       WHEN (OLD.job_id = '${job.id}') EXECUTE FUNCTION taken_first()`,
    );
    try {
      const res = await extend(job.id, owner.cookie);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        type: "/problems/bay-time-clash",
        clash: { bookingId: next.id, jobId: null },
      });
    } finally {
      await pg.owner.query("DROP TRIGGER taken_first ON bay_claim");
    }
    expect(await claimOf(next.id)).toEqual({ bay_id: b.bay.G1, slot: "10:00-12:00" });
  });

  it("only extends a Job that is In Progress", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00", { step: "checked_in" });
    const res = await extend(job.id, owner.cookie);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/job-not-in-progress");
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    const ownersCar = await jobAt(b, "G2", "08:00", "10:00");
    for (const who of [
      await signedIn("detailer", b.id),
      await signedIn("front_desk", other.id),
      await signedIn("branch_manager", other.id),
      sales,
      await signedIn("front_desk", b.id, job.customerId),
    ]) {
      expect((await extend(job.id, who.cookie)).status).toBe(403);
    }
    expect((await extend(ownersCar.id, (await signedIn("owner", null, ownersCar.customerId)).cookie)).status).toBe(403);
    expect(
      (await t.post("club", `/api/admin/jobs/${job.id}/extend`, { cookie: owner.cookie, body: { steps: 1 } })).status,
    ).toBe(403);
    expect(
      (await t.post("admin", `/api/admin/jobs/${job.id}/extend`, { cookie: clubCookie, body: { steps: 1 } })).status,
    ).toBe(401);
    expect((await t.post("admin", `/api/admin/jobs/${job.id}/extend`, { body: { steps: 1 } })).status).toBe(401);
    expect(await claimOf(job.id)).toEqual({ bay_id: b.bay.G1, slot: "08:00-10:00" });
  });

  it("rejects invalid input against the contract", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    for (const body of [{}, { steps: 0 }, { steps: 17 }, { steps: 1.5 }, { steps: "1" }, { steps: 1, minutes: 30 }]) {
      const res = await extend(job.id, owner.cookie, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await extend("not-a-uuid", owner.cookie)).status).toBe(400);
    expect((await extend(uuid(), owner.cookie)).status).toBe(404);
  });
});

const move = (bookingId: string, cookie: string, body: unknown) =>
  t.patch("admin", `/api/admin/bookings/${bookingId}/bay-time`, { cookie, body });

describe("PATCH /api/admin/bookings/{id}/bay-time", () => {
  it("moves a Booking to another Bay and start for its whole work, audited", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const booked = await bookingAt(b, "G1", "10:00", "12:00");
    const res = await move(booked.id, desk.cookie, { bayId: b.bay.G2, start: myt("13:30") });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: booked.id,
      bayId: b.bay.G2,
      bayCode: "G2",
      start: myt("13:30"),
      end: myt("15:30"),
    });
    expect(await claimOf(booked.id)).toEqual({ bay_id: b.bay.G2, slot: "13:30-15:30" });
    expect(await auditOf(booked.id)).toMatchObject([
      { action: "booking.move", actor_login_id: desk.id, customer_id: booked.customer.id },
    ]);
  });

  it("clears a clash once the Booking has somewhere to go", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    await bookingAt(b, "G2", "09:00", "12:00");
    await bookingAt(b, "F1", "09:00", "12:00", { service: "film" });
    const next = await bookingAt(b, "G1", "10:00", "12:00");
    expect(((await (await extend(job.id, owner.cookie)).json()) as { clash: unknown }).clash).toEqual({
      bookingId: next.id,
    });

    expect((await move(next.id, owner.cookie, { bayId: b.bay.G2, start: myt("12:00") })).status).toBe(200);
    const board = await boardOf(b, owner.cookie);
    expect(itemOn(board, next.id)?.clash).toBe(false);
    expect(itemOn(board, job.id)?.clash).toBe(false);
  });

  it("lets exactly one of two drags to the same Bay time win; the other is told it was just taken", async () => {
    const b = await makeBranch();
    const one = await bookingAt(b, "G1", "10:00", "12:00");
    const two = await bookingAt(b, "F1", "10:00", "12:00");
    const results = await Promise.all(
      [one, two].map((x) => move(x.id, owner.cookie, { bayId: b.bay.G2, start: myt("14:00") })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const lost = (await results.find((r) => r.status === 409)!.json()) as { type: string; nextStarts: string[] };
    expect(lost.type).toBe("/problems/just-taken");
    // G2 is the winner's until 16:00
    expect(lost.nextStarts).toEqual([new Date(myt("16:00")).toISOString()]);
    const inG2 = [await claimOf(one.id), await claimOf(two.id)].filter((c) => c?.bay_id === b.bay.G2);
    expect(inG2).toHaveLength(1);
  });

  it("offers the next starts on the Bay it was dropped on, not on any Bay of its type", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G2", "14:00", "15:00");
    const booked = await bookingAt(b, "G1", "10:00", "12:00");
    const res = await move(booked.id, owner.cookie, { bayId: b.bay.G2, start: myt("14:00") });
    expect(res.status).toBe(409);
    const lost = (await res.json()) as { type: string; nextStarts: string[] };
    expect(lost.type).toBe("/problems/just-taken");
    expect(lost.nextStarts).toEqual(["15:00", "15:30", "16:00"].map((t) => new Date(myt(t)).toISOString()));
  });

  it("doesn't count the Booking's own time when offering starts on its own Bay", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G2", "10:00", "12:00");
    const booked = await bookingAt(b, "G2", "14:00", "16:00");
    const res = await move(booked.id, owner.cookie, { bayId: b.bay.G2, start: myt("10:00") });
    expect(res.status).toBe(409);
    const lost = (await res.json()) as { nextStarts: string[] };
    expect(lost.nextStarts).toEqual(["12:00", "12:30", "13:00"].map((t) => new Date(myt(t)).toISOString()));
  });

  it("refuses a Bay that doesn't suit the work, another Branch's Bay, and starts the Branch doesn't offer", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    const booked = await bookingAt(b, "G1", "10:00", "12:00");
    for (const body of [
      { bayId: b.bay.W1, start: myt("13:00") },
      { bayId: other.bay.G1, start: myt("13:00") },
      { bayId: uuid(), start: myt("13:00") },
    ]) {
      const res = await move(booked.id, owner.cookie, body);
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/bay-unsuitable");
    }
    for (const start of [myt("13:10"), myt("17:00"), myt("07:00"), "2026-12-11T13:00:00+08:00"]) {
      const res = await move(booked.id, owner.cookie, { bayId: b.bay.G2, start });
      expect(res.status, start).toBe(422);
      expect(await problemType(res)).toBe("/problems/start-not-offered");
    }
    expect(await claimOf(booked.id)).toEqual({ bay_id: b.bay.G1, slot: "10:00-12:00" });
  });

  it("leaves the time it frees for Front Desk to give out", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G2", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const booked = await bookingAt(b, "G1", "08:00", "10:00");
    const car = await queued(b, "polish", 1);
    expect((await move(booked.id, owner.cookie, { bayId: b.bay.G1, start: myt("14:00") })).status).toBe(200);
    const [entry] = await pg.db.select().from(s.walkInEntry).where(eq(s.walkInEntry.id, car.id));
    expect(entry?.status).toBe("waiting");
  });

  it("only moves a Booking still waiting on the board", async () => {
    const b = await makeBranch();
    const booked = await bookingAt(b, "G1", "10:00", "12:00");
    await pg.owner.query("UPDATE booking SET status = 'cancelled' WHERE id = $1", [booked.id]);
    const res = await move(booked.id, owner.cookie, { bayId: b.bay.G2, start: myt("13:00") });
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/booking-not-movable");
  });

  it("refuses a Detailer's drag, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    const booked = await bookingAt(b, "G1", "10:00", "12:00");
    const body = { bayId: b.bay.G2, start: myt("13:00") };
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", other.id),
      await signedIn("branch_manager", other.id),
      await signedIn("branch_manager", b.id, booked.customerId),
    ]) {
      expect((await move(booked.id, who.cookie, body)).status).toBe(403);
    }
    expect(
      (await t.patch("club", `/api/admin/bookings/${booked.id}/bay-time`, { cookie: owner.cookie, body })).status,
    ).toBe(403);
    expect(
      (await t.patch("admin", `/api/admin/bookings/${booked.id}/bay-time`, { cookie: clubCookie, body })).status,
    ).toBe(401);
    expect(await claimOf(booked.id)).toEqual({ bay_id: b.bay.G1, slot: "10:00-12:00" });
  });

  it("rejects invalid input against the contract", async () => {
    const b = await makeBranch();
    const booked = await bookingAt(b, "G1", "10:00", "12:00");
    for (const body of [
      {},
      { bayId: b.bay.G2 },
      { start: myt("13:00") },
      { bayId: "G2", start: myt("13:00") },
      { bayId: b.bay.G2, start: "13:00" },
      { bayId: b.bay.G2, start: myt("13:00"), end: myt("15:00") },
    ]) {
      expect((await move(booked.id, owner.cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await move(uuid(), owner.cookie, { bayId: b.bay.G2, start: myt("13:00") })).status).toBe(404);
  });
});

const runDue = () => t.post("root", "/api/internal/run-due", { headers: { authorization: `Bearer ${SCHEDULER_KEY}` } });
const statusOf = async (bookingId: string) =>
  (
    await pg.owner.query<{ status: string; deposit_outcome: string | null }>(
      "SELECT status, deposit_outcome FROM booking WHERE id = $1",
      [bookingId],
    )
  ).rows[0];

describe("the no-show sweep", () => {
  it("leaves waiting cars waiting: the freed time goes out from the counter", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const missed = await bookingAt(b, "G2", "07:30", "09:30");
    const car = await queued(b, "polish", 1);
    expect((await runDue()).status).toBe(200);
    expect(await statusOf(missed.id)).toMatchObject({ status: "no_show" });
    const [entry] = await pg.db.select().from(s.walkInEntry).where(eq(s.walkInEntry.id, car.id));
    expect(entry).toMatchObject({ status: "waiting", jobId: null });
    expect(await inbox(pg.db, car.phone)).toEqual([]);
  });

  it("marks a wash after 15 minutes and other work after 30, keeps a paid Deposit and frees the Bay time", async () => {
    const b = await makeBranch();
    const washDue = await bookingAt(b, "W1", "07:45", "08:15", { service: "wash" });
    const washNotYet = await bookingAt(b, "G1", "07:46", "08:16", { service: "wash" });
    const polishDue = await bookingAt(b, "G2", "07:30", "09:30", { deposit: true });
    const polishNotYet = await bookingAt(b, "F1", "07:31", "09:31");

    expect((await runDue()).status).toBe(200);
    expect(await statusOf(washDue.id)).toEqual({ status: "no_show", deposit_outcome: null });
    expect(await statusOf(polishDue.id)).toEqual({ status: "no_show", deposit_outcome: "kept" });
    expect(await statusOf(washNotYet.id)).toEqual({ status: "confirmed", deposit_outcome: null });
    expect(await statusOf(polishNotYet.id)).toEqual({ status: "confirmed", deposit_outcome: null });
    expect(await claimOf(polishDue.id)).toBeUndefined();
    expect(await claimOf(polishNotYet.id)).toBeDefined();
    expect(await auditOf(polishDue.id)).toMatchObject([
      { action: "booking.no_show", actor_login_id: null, after: { depositOutcome: "kept" } },
    ]);

    const board = await boardOf(b, owner.cookie);
    expect(itemOn(board, polishDue.id)?.status).toBe("no_show");
  });

  it("keeps a paid Deposit or gives it back as the Booking Terms it was made under say", async () => {
    const b = await makeBranch();
    const kept = await bookingAt(b, "G1", "07:30", "09:30", { deposit: true, terms: TERMS.keep });
    const refunded = await bookingAt(b, "G2", "07:30", "09:30", { deposit: true, terms: TERMS.refund });
    expect((await runDue()).status).toBe(200);
    expect(await statusOf(kept.id)).toEqual({ status: "no_show", deposit_outcome: "kept" });
    expect(await statusOf(refunded.id)).toEqual({ status: "no_show", deposit_outcome: "refunded" });
    const payments = await pg.owner.query<{ booking_id: string; kind: string; amount_sen: number }>(
      "SELECT booking_id, kind, amount_sen FROM payment WHERE booking_id = ANY($1) ORDER BY kind",
      [[kept.id, refunded.id]],
    );
    expect(payments.rows.filter((p) => p.kind === "refund")).toEqual([
      { booking_id: refunded.id, kind: "refund", amount_sen: 10000 },
    ]);
    expect((await auditOf(refunded.id)).map((a) => a.action)).toEqual(["booking.no_show"]);
    const refundAudit = await pg.owner.query(
      "SELECT action, reason FROM audit_log WHERE target_type = 'payment' AND customer_id = $1",
      [refunded.customer.id],
    );
    expect(refundAudit.rows).toEqual([{ action: "payment.refund", reason: "no_show_terms" }]);
  });
});

// what an early finish calls: the freed Bay time goes down the queue
const pullQueue = (b: Branch) =>
  pg.db.transaction((tx) =>
    pullWalkInQueue(
      tx,
      { outbox: deps.outbox, audit: deps.audit },
      { branchId: b.id, now: new Date(myt("08:00")), byLoginId: null },
    ),
  );
const queueOf = async (b: Branch) =>
  (
    await pg.owner.query<{ id: string; status: string; job_id: string | null }>(
      "SELECT id, status, job_id FROM walk_in_entry WHERE branch_id = $1 ORDER BY position",
      [b.id],
    )
  ).rows;

describe("pulling the Walk-in Queue", () => {
  it("gives the freed time to the first waiting car it suits, which hears it's their turn", async () => {
    const b = await makeBranch();
    await bookingAt(b, "W1", "08:00", "18:00", { service: "wash" });
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const film = await queued(b, "film", 1);
    const polish = await queued(b, "polish", 2);

    expect(await pullQueue(b)).toHaveLength(1);
    const entries = await queueOf(b);
    expect(entries.map((e) => [e.id, e.status])).toEqual([
      [film.id, "waiting"],
      [polish.id, "assigned"],
    ]);
    expect(await claimOf(entries[1]!.job_id!)).toEqual({ bay_id: b.bay.G2, slot: "08:00-10:00" });
    const [job] = await pg.db.select().from(s.job).where(eq(s.job.id, entries[1]!.job_id!));
    expect(job).toMatchObject({ step: "checked_in", mileageKm: 51000, bookingId: null });
    const [turn] = await inbox(pg.db, polish.phone);
    expect(turn).toMatchObject({ event: "walk_in.your_turn" });
    expect(turn!.body).toContain("Bay G2");

    const board = await boardOf(b, owner.cookie);
    expect(board.queue.map((q) => [q.id, q.position, q.bayType, q.durationMin])).toEqual([[film.id, 1, "film", 240]]);
  });

  it("never lets a later car jump an earlier one the Bay suits", async () => {
    const b = await makeBranch();
    await bookingAt(b, "W1", "08:00", "18:00", { service: "wash" });
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    // G2 is free for two hours: enough for the second car, not for the first
    await bookingAt(b, "G2", "10:00", "18:00");
    await queued(b, ["polish", "wash"], 1);
    await queued(b, "polish", 2);
    expect(await pullQueue(b)).toEqual([]);
    expect((await queueOf(b)).map((e) => e.status)).toEqual(["waiting", "waiting"]);
  });

  it("passes over a car the Bay doesn't suit, so a wash can take the Wash Bay ahead of detailing", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "G2", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const polish = await queued(b, "polish", 1);
    const wash = await queued(b, "wash", 2);
    expect(await pullQueue(b)).toMatchObject([{ entryId: wash.id, bayCode: "W1" }]);
    expect((await queueOf(b)).map((e) => [e.id, e.status])).toEqual([
      [polish.id, "waiting"],
      [wash.id, "assigned"],
    ]);
  });
});

// a car waiting in the Walk-in Queue
async function queued(b: Branch, service: Service | Service[], position: number) {
  const { customer, vehicle } = await customerAndCar();
  const services = Array.isArray(service) ? service : [service];
  const [row] = await pg.db
    .insert(s.walkInEntry)
    .values({
      branchId: b.id,
      customerId: customer.id,
      vehicleId: vehicle.id,
      serviceIds: services.map((x) => SERVICE[x]),
      position,
      status: "waiting",
      mileageKm: 51000,
    })
    .returning();
  return { ...row!, phone: customer.phone };
}

const undo = (bookingId: string, cookie: string) =>
  t.post("admin", `/api/admin/bookings/${bookingId}/undo-no-show`, { cookie });

describe("POST /api/admin/bookings/{id}/undo-no-show", () => {
  it("puts a no-show back while its Bay time is still free", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const missed = await bookingAt(b, "G1", "07:30", "09:30", { deposit: true });
    await runDue();
    const res = await undo(missed.id, desk.cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: missed.id,
      bayId: b.bay.G1,
      bayCode: "G1",
      start: myt("07:30"),
      end: myt("09:30"),
    });
    expect(await statusOf(missed.id)).toEqual({ status: "confirmed", deposit_outcome: null });
    expect(await claimOf(missed.id)).toEqual({ bay_id: b.bay.G1, slot: "07:30-09:30" });
    expect((await auditOf(missed.id)).map((a) => a.action)).toEqual(["booking.no_show", "booking.undo_no_show"]);
    await runDue();
    expect(await statusOf(missed.id)).toMatchObject({ status: "confirmed" });

    const again = await undo(missed.id, desk.cookie);
    expect(again.status).toBe(409);
    expect(await problemType(again)).toBe("/problems/not-a-no-show");
  });

  it("is refused once the Bay time has gone to someone else", async () => {
    const b = await makeBranch();
    const missed = await bookingAt(b, "G1", "07:30", "09:30");
    await runDue();
    await jobAt(b, "G1", "08:00", "09:00");
    const res = await undo(missed.id, owner.cookie);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/bay-time-clash");
    expect(await statusOf(missed.id)).toMatchObject({ status: "no_show" });
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    const missed = await bookingAt(b, "G1", "07:30", "09:30");
    await runDue();
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("front_desk", other.id),
      await signedIn("front_desk", b.id, missed.customerId),
    ]) {
      expect((await undo(missed.id, who.cookie)).status).toBe(403);
    }
    expect(
      (await t.post("root", `/api/admin/bookings/${missed.id}/undo-no-show`, { cookie: owner.cookie })).status,
    ).toBe(403);
    expect((await undo(missed.id, clubCookie)).status).toBe(401);
    expect((await undo("nope", owner.cookie)).status).toBe(400);
    expect(await statusOf(missed.id)).toMatchObject({ status: "no_show" });
  });
});

const register = (cookie: string, body: Record<string, unknown>) =>
  t.post("admin", "/api/admin/walk-ins", { cookie, body });
const walkIn = (b: Branch, over: Record<string, unknown> = {}) => ({
  branchId: b.id,
  phone: fakePhone(),
  name: "Siti Walk-in",
  messageLanguage: "ms",
  vehicle: { plate: "WKN 4410", make: "Perodua", model: "Bezza", sizeClass: "M" },
  serviceIds: [SERVICE.polish],
  mileageKm: 61000,
  placement: { to: "queue" },
  termsAcceptedVersion: 2,
  ...over,
});
type WalkIn = {
  id: string;
  status: string;
  position: number;
  estimatedStart: string | null;
  customer: { id: string; name: string; created: boolean };
  job: { id: string; bayCode: string; start: string; end: string } | null;
};

describe("POST /api/admin/walk-ins", () => {
  it("registers a new Customer by phone in their language and puts the car in the Bay Front Desk chose", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    const body = walkIn(b, { placement: { to: "bay", bayId: b.bay.G2 } });
    const res = await register(desk.cookie, body);
    expect(res.status).toBe(201);
    const made = (await res.json()) as WalkIn;
    expect(made).toMatchObject({
      status: "assigned",
      customer: { name: "Siti Walk-in", created: true },
      job: { bayCode: "G2", start: myt("08:00"), end: myt("10:00") },
    });
    const [customer] = await pg.db
      .select()
      .from(s.customer)
      .where(eq(s.customer.phone, body.phone as string));
    expect(customer).toMatchObject({ messageLanguage: "ms", name: "Siti Walk-in" });
    const [job] = await pg.db.select().from(s.job).where(eq(s.job.id, made.job!.id));
    expect(job).toMatchObject({ step: "checked_in", bookingId: null, mileageKm: 61000, customerId: customer!.id });
    const [work] = await pg.db.select().from(s.agreedWork).where(eq(s.agreedWork.jobId, job!.id));
    expect(work).toMatchObject({ version: 1, status: "proposed", totalSen: 30000 });
    expect((await auditOf(made.id)).map((a) => a.action)).toEqual(["walk_in.register", "walk_in.assign"]);
    const [accepted] = await pg.db
      .select()
      .from(s.termsAcceptance)
      .where(eq(s.termsAcceptance.customerId, customer!.id));
    expect(accepted).toMatchObject({ termsVersionId: TERMS.keep, channel: "at_checkin", recordedByLoginId: desk.id });
    expect((await auditOf(customer!.id)).map((a) => a.action)).toEqual(["customer.create", "terms.accept"]);
    expect(await inbox(pg.db, body.phone as string)).toEqual([]);
  });

  it("refuses until the Customer accepts the current Booking Terms", async () => {
    const b = await makeBranch();
    const res = await register(owner.cookie, walkIn(b, { termsAcceptedVersion: 1 }));
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/terms-not-accepted");
    const entries = await pg.owner.query("SELECT 1 FROM walk_in_entry WHERE branch_id = $1", [b.id]);
    expect(entries.rows).toHaveLength(0);
  });

  it("refuses a chosen Bay that doesn't suit the work or isn't free now for all of it", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    await bookingAt(b, "G1", "09:00", "11:00");
    for (const bayId of [b.bay.W1, other.bay.G2]) {
      const res = await register(owner.cookie, walkIn(b, { placement: { to: "bay", bayId } }));
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/bay-unsuitable");
    }
    const busy = await register(owner.cookie, walkIn(b, { placement: { to: "bay", bayId: b.bay.G1 } }));
    expect(busy.status).toBe(409);
    expect(await problemType(busy)).toBe("/problems/no-bay-free");
    const entries = await pg.owner.query("SELECT 1 FROM walk_in_entry WHERE branch_id = $1", [b.id]);
    expect(entries.rows).toHaveLength(0);
  });

  it("finds a known Customer by phone and leaves their details as they are", async () => {
    const b = await makeBranch();
    const known = await makeCustomer(pg.db, { name: "Known Customer", messageLanguage: "zh-CN" });
    const res = await register(owner.cookie, walkIn(b, { phone: known.phone, name: "Someone Else" }));
    expect(res.status).toBe(201);
    expect(((await res.json()) as WalkIn).customer).toEqual({ id: known.id, name: "Known Customer", created: false });
    const [still] = await pg.db.select().from(s.customer).where(eq(s.customer.id, known.id));
    expect(still).toMatchObject({ name: "Known Customer", messageLanguage: "zh-CN" });
  });

  it("queues the car with an estimated start that counts the cars ahead of it", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "08:00", "11:00");
    await bookingAt(b, "G2", "08:00", "10:30");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const res = await register(owner.cookie, walkIn(b));
    expect(res.status).toBe(201);
    const first = (await res.json()) as WalkIn;
    expect(first).toMatchObject({ status: "waiting", position: 1, estimatedStart: myt("10:30"), job: null });
    const wash = walkIn(b, { serviceIds: [SERVICE.wash], placement: { to: "bay", bayId: b.bay.W1 } });
    expect(await (await register(owner.cookie, wash)).json()).toMatchObject({
      status: "assigned",
      job: { bayCode: "W1" },
    });
    const second = (await (await register(owner.cookie, walkIn(b))).json()) as WalkIn;
    expect(second).toMatchObject({ status: "waiting", position: 3, estimatedStart: myt("11:00") });

    const board = await boardOf(b, owner.cookie);
    expect(board.queue).toEqual([
      expect.objectContaining({ id: first.id, position: 1, estimatedStart: myt("10:30") }),
      expect.objectContaining({ id: second.id, position: 3, estimatedStart: myt("11:00") }),
    ]);
    // G2 frees up early and the first car takes it, so the second one's wait is worked out again
    await pg.owner.query("DELETE FROM bay_claim WHERE bay_id = $1", [b.bay.G2]);
    expect((await pull(first.id, owner.cookie)).status).toBe(200);
    expect((await boardOf(b, owner.cookie)).queue).toEqual([
      expect.objectContaining({ id: second.id, estimatedStart: myt("10:00") }),
    ]);
  });

  it("queues a car Front Desk sends to the queue even with a Bay free now", async () => {
    const b = await makeBranch();
    const made = (await (await register(owner.cookie, walkIn(b))).json()) as WalkIn;
    expect(made).toMatchObject({ status: "waiting", estimatedStart: myt("08:00"), job: null });
  });

  it("refuses detailing when no Bay is free for the whole work before closing, so the screen offers a Booking", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "08:00", "17:00");
    await bookingAt(b, "G2", "08:00", "16:30");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const res = await register(owner.cookie, walkIn(b));
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/no-bay-before-closing");
  });

  it("refuses a Service the Branch doesn't offer", async () => {
    const b = await makeBranch();
    await pg.owner.query("DELETE FROM branch_service WHERE branch_id = $1 AND service_id = $2", [b.id, SERVICE.film]);
    const res = await register(owner.cookie, walkIn(b, { serviceIds: [SERVICE.film] }));
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/service-not-offered");
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    for (const who of [await signedIn("detailer", b.id), sales, await signedIn("front_desk", other.id)]) {
      expect((await register(who.cookie, walkIn(b))).status).toBe(403);
    }
    const mine = await makeCustomer(pg.db);
    const desk = await signedIn("front_desk", b.id, mine.id);
    expect((await register(desk.cookie, walkIn(b, { phone: mine.phone }))).status).toBe(403);
    expect((await t.post("club", "/api/admin/walk-ins", { cookie: owner.cookie, body: walkIn(b) })).status).toBe(403);
    expect((await register(clubCookie, walkIn(b))).status).toBe(401);
    const entries = await pg.owner.query("SELECT 1 FROM walk_in_entry WHERE branch_id = $1", [b.id]);
    expect(entries.rows).toHaveLength(0);
  });

  it("rejects invalid input against the contract", async () => {
    const b = await makeBranch();
    for (const over of [
      { phone: fakePhone().slice(1) },
      { placement: { to: "bay" } },
      { placement: { to: "somewhere" } },
      { termsAcceptedVersion: 0 },
      { messageLanguage: "fr" },
      { serviceIds: [] },
      { serviceIds: [SERVICE.polish, SERVICE.polish] },
      { mileageKm: -1 },
      { vehicle: { plate: "W", sizeClass: "M" } },
      { vehicle: { plate: "WKN 4410", sizeClass: "XXL" } },
      { priceSen: 0 },
    ]) {
      expect((await register(owner.cookie, walkIn(b, over))).status, JSON.stringify(over)).toBe(400);
    }
    for (const key of ["mileageKm", "placement", "termsAcceptedVersion"]) {
      const missing: Record<string, unknown> = walkIn(b);
      delete missing[key];
      expect((await register(owner.cookie, missing)).status, key).toBe(400);
    }
    expect((await register(owner.cookie, walkIn(b, { branchId: uuid() }))).status).toBe(404);
  });
});

const pull = (entryId: string, cookie: string, body: Record<string, unknown> = {}) =>
  t.post("admin", `/api/admin/walk-ins/${entryId}/assign`, { cookie, body });

describe("POST /api/admin/walk-ins/{id}/assign", () => {
  it("pulls a waiting car into a Bay free now, sends 'your turn', and lets only one of two pulls win", async () => {
    const b = await makeBranch();
    const desk = await signedIn("front_desk", b.id);
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const car = await queued(b, "polish", 1);

    const results = await Promise.all([pull(car.id, desk.cookie), pull(car.id, desk.cookie)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const won = (await results.find((r) => r.status === 200)!.json()) as WalkIn;
    expect(won).toMatchObject({ status: "assigned", job: { bayCode: "G2", start: myt("08:00"), end: myt("10:00") } });
    expect(await problemType(results.find((r) => r.status === 409)!)).toBe("/problems/walk-in-not-waiting");
    expect(await inbox(pg.db, car.phone)).toHaveLength(1);
  });

  it("takes the Bay Front Desk chooses, if it suits the work and is free now for all of it", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "09:00", "11:00");
    const car = await queued(b, "polish", 1);
    const unsuitable = await pull(car.id, owner.cookie, { bayId: b.bay.W1 });
    expect(unsuitable.status).toBe(422);
    expect(await problemType(unsuitable)).toBe("/problems/bay-unsuitable");
    const busy = await pull(car.id, owner.cookie, { bayId: b.bay.G1 });
    expect(busy.status).toBe(409);
    expect(await problemType(busy)).toBe("/problems/no-bay-free");
    const res = await pull(car.id, owner.cookie, { bayId: b.bay.F1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "assigned", job: { bayCode: "F1", start: myt("08:00") } });
  });

  it("keeps the queue's order: a Bay an earlier waiting car suits goes to that car first", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const first = await queued(b, "polish", 1);
    const second = await queued(b, "wash", 2);

    const jumped = await pull(second.id, owner.cookie, { bayId: b.bay.G2 });
    expect(jumped.status).toBe(409);
    expect(await problemType(jumped)).toBe("/problems/queue-order");
    expect(await inbox(pg.db, second.phone)).toHaveLength(0);

    // the Wash Bay doesn't suit the polish, so the wash can have it
    const washed = await pull(second.id, owner.cookie);
    expect(washed.status).toBe(200);
    expect(await washed.json()).toMatchObject({ job: { bayCode: "W1" } });
    expect(await (await pull(first.id, owner.cookie)).json()).toMatchObject({ job: { bayCode: "G2" } });
  });

  it("says so when no suitable Bay is free now", async () => {
    const b = await makeBranch();
    await bookingAt(b, "G1", "08:00", "18:00");
    await bookingAt(b, "G2", "08:00", "09:00");
    await bookingAt(b, "F1", "08:00", "18:00", { service: "film" });
    const car = await queued(b, "polish", 1);
    const res = await pull(car.id, owner.cookie);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/no-bay-free");
  });

  it("is refused to a Detailer, Sales, another Branch, the actor's own Customer and other sites", async () => {
    const b = await makeBranch();
    const other = await makeBranch();
    const car = await queued(b, "polish", 1);
    for (const who of [
      await signedIn("detailer", b.id),
      sales,
      await signedIn("branch_manager", other.id),
      await signedIn("front_desk", b.id, car.customerId),
    ]) {
      expect((await pull(car.id, who.cookie)).status).toBe(403);
    }
    expect(
      (await t.post("club", `/api/admin/walk-ins/${car.id}/assign`, { cookie: owner.cookie, body: {} })).status,
    ).toBe(403);
    expect((await pull(car.id, owner.cookie, { bayId: "G1" })).status).toBe(400);
    expect((await pull(car.id, clubCookie)).status).toBe(401);
    expect((await pull("nope", owner.cookie)).status).toBe(400);
    expect((await pull(uuid(), owner.cookie)).status).toBe(404);
  });
});

describe("the board", () => {
  it("names each Job's Detailer", async () => {
    const b = await makeBranch();
    const detailer = await makeStaff(pg.db, "detailer", b.id, { staffDisplayName: "Wan Detailer" });
    const job = await jobAt(b, "G1", "08:00", "10:00", { detailerId: detailer.id });
    const unassigned = await jobAt(b, "G2", "08:00", "10:00");
    const board = await boardOf(b, owner.cookie);
    expect(itemOn(board, job.id)?.detailer).toEqual({ id: detailer.id, name: "Wan Detailer" });
    expect(itemOn(board, unassigned.id)?.detailer).toBeNull();
  });

  it("suggests a free suitable Bay for a clashing Booking's whole time, for a one-click move", async () => {
    const b = await makeBranch();
    const job = await jobAt(b, "G1", "08:00", "10:00");
    const g2 = await bookingAt(b, "G2", "09:00", "12:00");
    await bookingAt(b, "F1", "09:00", "12:00", { service: "film" });
    const next = await bookingAt(b, "G1", "10:00", "12:00");
    await extend(job.id, owner.cookie);
    expect(itemOn(await boardOf(b, owner.cookie), next.id)?.suggestedMove).toBeNull();

    await pg.owner.query("DELETE FROM bay_claim WHERE booking_id = $1", [g2.id]);
    await pg.owner.query("UPDATE booking SET status = 'cancelled' WHERE id = $1", [g2.id]);
    const board = await boardOf(b, owner.cookie);
    expect(itemOn(board, next.id)).toMatchObject({
      clash: true,
      suggestedMove: { bayId: b.bay.G2, start: myt("10:00") },
    });
    const move = itemOn(board, next.id)!.suggestedMove!;
    expect(
      (await t.patch("admin", `/api/admin/bookings/${next.id}/bay-time`, { cookie: owner.cookie, body: move })).status,
    ).toBe(200);
    expect(itemOn(await boardOf(b, owner.cookie), next.id)).toMatchObject({ clash: false, suggestedMove: null });
  });

  it("shows the Walk-in Queue only on today's board", async () => {
    const b = await makeBranch();
    await queued(b, "polish", 1);
    expect((await boardOf(b, owner.cookie)).queue).toHaveLength(1);
    expect((await boardOf(b, owner.cookie, "2026-12-13")).queue).toEqual([]);
  });
});
