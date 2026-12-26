import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { makeBranch, makeCustomer, makeVehicle } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg, {}, () => ({ storage: bucket.storage }));

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();
const TODAY = "2026-12-12";

type Step = (typeof s.job.$inferInsert)["step"];
type DetailerJob = {
  id: string;
  code: string;
  step: string;
  stage: string;
  bay: { id: string; code: string };
  start: string;
  end: string;
  customer: { firstName: string };
  vehicle: { make: string | null; model: string | null; colour: string | null; plate: string | null };
  damageNotes: string | null;
  agreedWork: { version: number; status: string; lines: { name: unknown; durationMin: number }[] };
  photos: { id: string; purpose: string }[];
};

let branchId: string;
let otherBranchId: string;
let polishId: string;
const bays: string[] = [];

type Who = { id: string; cookie: string };
const staff = {} as Record<
  "desk" | "manager" | "owner" | "otherDesk" | "otherManager" | "detailer" | "secondDetailer" | "sales",
  Who
>;
let movedDetailer: Who;
let ownDetailer: Who & { customerId: string };

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  const [polish] = await pg.db
    .insert(s.service)
    .values({
      code: "polish",
      name: { en: "Fine Polish", ms: "Pengilatan Halus" },
      bayType: "general",
      pricing: "size_class",
      isAddon: false,
      isWash: false,
      startsCareReminder: false,
      givesWarranty: false,
      bookableOnline: true,
      sort: 1,
    })
    .returning();
  polishId = polish!.id;
  await pg.db.insert(s.serviceRate).values({ serviceId: polishId, sizeClass: "M", priceSen: 30000, durationMin: 120 });

  const main = await makeBranch(pg.db, company!.id, 80);
  branchId = main.branch.id;
  bays.push(...main.bays.map((b) => b.id));
  otherBranchId = (await makeBranch(pg.db, company!.id)).branch.id;

  const signIn = async (...args: Parameters<typeof makeStaff>): Promise<Who> => {
    const row = await makeStaff(...args);
    return { id: row.id, cookie: await signInStaff(t, row.email!) };
  };
  staff.desk = await signIn(pg.db, "front_desk", branchId);
  staff.manager = await signIn(pg.db, "branch_manager", branchId);
  staff.owner = await signIn(pg.db, "owner", null);
  staff.otherDesk = await signIn(pg.db, "front_desk", otherBranchId);
  staff.otherManager = await signIn(pg.db, "branch_manager", otherBranchId);
  staff.detailer = await signIn(pg.db, "detailer", branchId);
  staff.secondDetailer = await signIn(pg.db, "detailer", branchId);
  staff.sales = await signIn(pg.db, "sales", null);
  movedDetailer = await signIn(pg.db, "detailer", otherBranchId);
  const own = await makeCustomer(pg.db);
  ownDetailer = {
    customerId: own.id,
    ...(await signIn(pg.db, "detailer", branchId, { customerId: own.id, phone: own.phone })),
  };
});

// an In Progress Job with agreed work, its Bay time held today
let nextBay = 0;
async function assignedJob(
  opts: {
    detailerId?: string | null;
    customerId?: string;
    step?: Step;
    hours?: [string, string];
    day?: string;
    workStatus?: "proposed" | "agreed" | "declined";
  } = {},
) {
  const customerId = opts.customerId ?? (await makeCustomer(pg.db, { name: "Ahmad Rizal" })).id;
  const vehicle = await makeVehicle(pg.db, customerId, {
    plate: "WXY 8812",
    make: "Honda",
    model: "Civic FE",
    colour: "White",
  });
  const [from, to] = opts.hours ?? ["10:00", "14:00"];
  const day = opts.day ?? TODAY;
  const range = `[${myt(`${day} ${from}`)},${myt(`${day} ${to}`)})`;
  const bayId = bays[nextBay++]!;
  const [row] = await pg.db
    .insert(s.job)
    .values({
      code: `J${uuid().slice(-8).toUpperCase()}`,
      branchId,
      bayId,
      customerId,
      vehicleId: vehicle.id,
      step: opts.step ?? "in_progress",
      sizeClass: "M",
      mileageKm: 42000,
      damageNotes: "Scratch on the rear bumper",
      assignedDetailerId: opts.detailerId === undefined ? staff.detailer.id : opts.detailerId,
      occupiedRange: range,
    })
    .returning();
  await pg.db.insert(s.bayClaim).values({ bayId, timeRange: range, jobId: row!.id });
  const [work] = await pg.db
    .insert(s.agreedWork)
    .values({
      jobId: row!.id,
      version: 1,
      status: opts.workStatus ?? "agreed",
      totalSen: 30000,
      approval: (opts.workStatus ?? "agreed") === "agreed" ? "price_down" : null,
    })
    .returning();
  await pg.db.insert(s.agreedWorkLine).values({
    agreedWorkId: work!.id,
    serviceId: polishId,
    priceSen: 30000,
    durationMin: 240,
    tierDiscountable: true,
  });
  return row!;
}

const myJobs = (who: { cookie?: string | undefined }, site: "admin" | "club" = "admin") =>
  t.get(site, "/api/admin/my-jobs", { cookie: who.cookie });
const myJob = (id: string, who: { cookie?: string | undefined }, site: "admin" | "club" = "admin") =>
  t.get(site, `/api/admin/my-jobs/${id}`, { cookie: who.cookie });
const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;

describe("My Jobs and the one-step view", () => {
  it("lists the Detailer's Jobs for today, with what the one-step view shows", async () => {
    const mine = await assignedJob({ hours: ["10:00", "14:00"] });
    const earlier = await assignedJob({ hours: ["08:00", "09:30"] });
    await assignedJob({ detailerId: staff.secondDetailer.id });
    await assignedJob({ detailerId: null, step: "checked_in" });
    await assignedJob({ day: "2026-12-13" });
    await assignedJob({ step: "cancelled" });

    const res = await myJobs(staff.detailer);
    expect(res.status).toBe(200);
    const { jobs } = (await res.json()) as { jobs: DetailerJob[] };
    expect(jobs.map((j) => j.id)).toEqual([earlier.id, mine.id]);
    expect(jobs[1]).toEqual({
      id: mine.id,
      code: mine.code,
      step: "in_progress",
      stage: "in_progress",
      bay: { id: mine.bayId, code: expect.any(String) },
      start: myt(`${TODAY} 10:00`),
      end: myt(`${TODAY} 14:00`),
      customer: { firstName: "Ahmad" },
      vehicle: { make: "Honda", model: "Civic FE", colour: "White", plate: "WXY 8812" },
      damageNotes: "Scratch on the rear bumper",
      agreedWork: {
        version: 1,
        status: "agreed",
        lines: [{ name: { en: "Fine Polish", ms: "Pengilatan Halus" }, customDescription: null, durationMin: 240 }],
      },
      photos: [],
    });

    const one = await myJob(mine.id, staff.detailer);
    expect(one.status).toBe(200);
    expect(await one.json()).toEqual(jobs[1]);
  });

  it("says which of the Detailer's dots the Job is on: Agreed Work once it's sent or decided", async () => {
    const fresh = await assignedJob({ step: "checked_in", workStatus: "proposed" });
    const sent = await assignedJob({ step: "checked_in", workStatus: "proposed" });
    await pg.db.insert(s.jobEvent).values({
      jobId: sent.id,
      kind: "agreed_work",
      byLoginId: staff.desk.id,
      at: new Date(),
      data: { action: "sent", version: 1 },
    });
    const agreed = await assignedJob({ step: "checked_in" });
    const declined = await assignedJob({ step: "checked_in", workStatus: "declined" });
    const inQc = await assignedJob({ step: "qc" });

    const stages = [];
    for (const job of [fresh, sent, agreed, declined, inQc]) {
      const res = await myJob(job.id, staff.detailer);
      stages.push(((await res.json()) as DetailerJob).stage);
    }
    expect(stages).toEqual(["check_in", "agreed_work", "agreed_work", "agreed_work", "qc"]);
  });

  it("never sends the Customer's phone, Points or history", async () => {
    const customer = await makeCustomer(pg.db, {
      name: "Ahmad Rizal",
      pointsBalance: 4321,
      pointsPending: 1121,
      tier: "gold",
    });
    const past = await assignedJob({ customerId: customer.id, step: "collected", day: "2026-11-01" });
    const job = await assignedJob({ customerId: customer.id });

    for (const res of [await myJobs(staff.detailer), await myJob(job.id, staff.detailer)]) {
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain(job.code);
      for (const leak of [
        customer.phone,
        customer.phone.slice(1),
        "Rizal",
        "4321",
        "1121",
        "gold",
        customer.id,
        past.code,
        past.id,
      ]) {
        expect(body, leak).not.toContain(leak);
      }
      expect(body).not.toMatch(/phone|points|tier|history|mileage|price|total/i);
    }
  });
});

// moves the Demo Clock to a MYT time today; the real clock stays at 08:00
async function clockAt(time: string) {
  const offset = Date.parse(myt(`${TODAY} ${time}`)) - t.now().getTime();
  await pg.owner.query(
    "INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET clock_offset_ms = $1",
    [offset],
  );
}

const advance = (id: string, who: { cookie?: string | undefined } = staff.detailer, site: "admin" | "club" = "admin") =>
  t.post(site, `/api/admin/jobs/${id}/advance`, { cookie: who.cookie });
const jobRow = async (id: string) => (await pg.db.select().from(s.job).where(eq(s.job.id, id)))[0]!;
// the Job's own range and its Bay claim, as [start, end] each
async function bayTimeOf(id: string) {
  const { rows } = await pg.owner.query<{ job: Date[]; claim: Date[] }>(
    `SELECT ARRAY[lower(j.occupied_range), upper(j.occupied_range)] AS job,
            ARRAY[lower(c.time_range), upper(c.time_range)] AS claim
     FROM job j JOIN bay_claim c ON c.job_id = j.id WHERE j.id = $1`,
    [id],
  );
  const { job, claim } = rows[0]!;
  return { job: job.map((d) => d.toISOString()), claim: claim.map((d) => d.toISOString()) };
}
const stepEvents = (id: string) =>
  pg.db
    .select()
    .from(s.jobEvent)
    .where(and(eq(s.jobEvent.jobId, id), eq(s.jobEvent.kind, "step")));
const auditFor = async (targetId: string) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string }>(
      "SELECT action, actor_login_id FROM audit_log WHERE target_id = $1 ORDER BY id",
      [targetId],
    )
  ).rows;

describe("advancing a step", () => {
  it("moves an In Progress Job into QC and frees the rest of its Bay time", async () => {
    const job = await assignedJob({ hours: ["10:00", "14:00"] });
    await clockAt("12:00");
    try {
      const res = await advance(job.id);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        id: job.id,
        step: "qc",
        start: myt(`${TODAY} 10:00`),
        end: myt(`${TODAY} 12:00`),
      });
    } finally {
      await clockAt("08:00");
    }

    expect((await jobRow(job.id)).step).toBe("qc");
    const freed = [myt(`${TODAY} 10:00`), myt(`${TODAY} 12:00`)];
    expect(await bayTimeOf(job.id)).toEqual({ job: freed, claim: freed });
    // the afternoon is free for someone else
    const next = await assignedJob({ hours: ["16:00", "17:00"] });
    await pg.db
      .update(s.bayClaim)
      .set({ bayId: job.bayId, timeRange: `[${myt(`${TODAY} 12:00`)},${myt(`${TODAY} 14:00`)})` })
      .where(eq(s.bayClaim.jobId, next.id));

    expect(await stepEvents(job.id)).toEqual([
      expect.objectContaining({ byLoginId: staff.detailer.id, data: { step: "qc" } }),
    ]);
    expect(await auditFor(job.id)).toEqual([{ action: "job.advance", actor_login_id: staff.detailer.id }]);
  });

  it("hands the freed Bay time to the next car waiting in the Walk-in Queue", async () => {
    const job = await assignedJob({ hours: ["10:00", "16:00"] });
    const walkIn = await makeCustomer(pg.db);
    const vehicle = await makeVehicle(pg.db, walkIn.id, { plate: "WVA 1201" });
    const [waiting] = await pg.db
      .insert(s.walkInEntry)
      .values({
        branchId,
        customerId: walkIn.id,
        vehicleId: vehicle.id,
        serviceIds: [polishId],
        position: 1,
        status: "waiting",
        mileageKm: 51000,
      })
      .returning();
    await clockAt("12:00");
    try {
      expect((await advance(job.id)).status).toBe(200);
    } finally {
      await clockAt("08:00");
    }
    const [entry] = await pg.db.select().from(s.walkInEntry).where(eq(s.walkInEntry.id, waiting!.id));
    expect(entry!.status).toBe("assigned");
  });

  it("keeps an overrunning Job's Bay time as it is", async () => {
    const job = await assignedJob({ hours: ["09:00", "10:00"] });
    await clockAt("11:00");
    try {
      expect((await advance(job.id)).status).toBe(200);
    } finally {
      await clockAt("08:00");
    }
    const held = [myt(`${TODAY} 09:00`), myt(`${TODAY} 10:00`)];
    expect(await bayTimeOf(job.id)).toEqual({ job: held, claim: held });
  });

  it("never moves a Job past QC, whoever asks", async () => {
    for (const step of ["qc", "ready"] as const) {
      const job = await assignedJob({ step });
      for (const who of [staff.detailer, staff.desk, staff.manager, staff.owner]) {
        const res = await advance(job.id, who);
        expect(res.status, step).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
      expect((await jobRow(job.id)).step).toBe(step);
    }
    const job = await assignedJob();
    expect((await advance(job.id)).status).toBe(200);
    expect((await advance(job.id)).status).toBe(403);
    expect((await jobRow(job.id)).step).toBe("qc");
  });

  it("refuses a Job that hasn't started, is collected or was cancelled", async () => {
    const waiting = await assignedJob({ step: "checked_in", detailerId: null });
    const early = await advance(waiting.id, staff.desk);
    expect(early.status).toBe(409);
    expect(await problemType(early)).toBe("/problems/job-not-started");

    for (const step of ["collected", "cancelled"] as const) {
      const job = await assignedJob({ step });
      const closed = await advance(job.id);
      expect(closed.status, step).toBe(409);
      expect(await problemType(closed)).toBe("/problems/job-closed");
      expect((await jobRow(job.id)).step).toBe(step);
    }
  });

  it("lets the Branch's staff advance a Job too", async () => {
    for (const who of [staff.desk, staff.manager, staff.owner]) {
      const job = await assignedJob();
      expect((await advance(job.id, who)).status).toBe(200);
    }
  });
});

// holds the Job's row lock from outside the app, so racing requests queue behind it
async function lockedRace(id: string, calls: (() => Response | Promise<Response>)[]) {
  const holder = await pg.owner.connect();
  const waiting = async (count: number) => {
    for (let i = 0; i < 80; i++) {
      const { rows } = await pg.owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND state = 'active'",
      );
      if (rows[0]!.n >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT 1 FROM job WHERE id = $1 FOR UPDATE", [id]);
    const fired: (Response | Promise<Response>)[] = [];
    for (const call of calls) {
      fired.push(call());
      await waiting(fired.length);
    }
    await holder.query("COMMIT");
    return await Promise.all(fired);
  } finally {
    holder.release();
  }
}

describe("two advances at once", () => {
  it("move the Job one step, not two", { timeout: 20_000 }, async () => {
    const job = await assignedJob();
    const results = await lockedRace(job.id, [() => advance(job.id), () => advance(job.id)]);
    expect(results.map((r) => r.status)).toEqual([200, 409]);
    expect(await problemType(results[1]!)).toBe("/problems/job-changed");
    expect((await jobRow(job.id)).step).toBe("qc");
    expect(await stepEvents(job.id)).toHaveLength(1);
    expect((await auditFor(job.id)).filter((a) => a.action === "job.advance")).toHaveLength(1);
  });
});

async function uploadPhoto(jobId: string, purpose: "job_progress" | "job_problem", who: Who = staff.detailer) {
  const file = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#36c" } })
    .jpeg()
    .toBuffer();
  const asked = await t.post("admin", "/api/admin/uploads", {
    cookie: who.cookie,
    body: { purpose, ownerId: jobId, contentType: "image/jpeg", bytes: file.length },
  });
  if (asked.status !== 201) return { status: asked.status };
  const presigned = (await asked.json()) as { uploadId: string; url: string; fields: Record<string, string> };
  expect((await postToBucket(presigned, file)).status).toBe(204);
  const done = await t.post("admin", `/api/admin/uploads/${presigned.uploadId}/complete`, { cookie: who.cookie });
  expect(done.status).toBe(201);
  return { status: 201, id: ((await done.json()) as { id: string }).id };
}

describe("progress photos", () => {
  it("a Detailer adds them to their Job and sees them in the one-step view", async () => {
    const job = await assignedJob();
    const added = await uploadPhoto(job.id, "job_progress");
    expect(added.status).toBe(201);

    const [saved] = await pg.db.select().from(s.photo).where(eq(s.photo.id, added.id!));
    expect(saved).toMatchObject({ purpose: "job_progress", ownerId: job.id, uploadedByLoginId: staff.detailer.id });
    const events = await pg.db
      .select()
      .from(s.jobEvent)
      .where(and(eq(s.jobEvent.jobId, job.id), eq(s.jobEvent.kind, "photo")));
    expect(events).toEqual([
      expect.objectContaining({ byLoginId: staff.detailer.id, data: { photoId: added.id, purpose: "job_progress" } }),
    ]);

    const view = (await (await myJob(job.id, staff.detailer)).json()) as DetailerJob;
    expect(view.photos).toEqual([{ id: added.id, purpose: "job_progress" }]);
    const link = await t.get("admin", `/api/admin/photos/${added.id}/link`, { cookie: staff.detailer.cookie });
    expect(link.status).toBe(200);
    const notMine = await t.get("admin", `/api/admin/photos/${added.id}/link`, {
      cookie: staff.secondDetailer.cookie,
    });
    expect(notMine.status).toBe(403);
  });

  it("refuses a Detailer the Job isn't assigned to", async () => {
    const job = await assignedJob({ detailerId: staff.secondDetailer.id });
    expect((await uploadPhoto(job.id, "job_progress")).status).toBe(403);
    expect((await uploadPhoto(job.id, "job_problem")).status).toBe(403);
    expect(await pg.db.select().from(s.photo).where(eq(s.photo.ownerId, job.id))).toEqual([]);
  });
});

const reportProblem = (
  id: string,
  body: unknown,
  who: { cookie?: string | undefined } = staff.detailer,
  site: "admin" | "club" = "admin",
) => t.post(site, `/api/admin/jobs/${id}/problems`, { cookie: who.cookie, body });

describe("reporting a Problem", () => {
  it("reaches Front Desk with no email by WhatsApp, in their language", async () => {
    const phoneOnly = await makeStaff(pg.db, "front_desk", branchId, { email: null, uiLanguage: "ms" });
    try {
      const job = await assignedJob();
      expect((await reportProblem(job.id, { note: "Calar pada bonet" })).status).toBe(201);
      const [message] = await pg.db
        .select()
        .from(s.devInboxMessage)
        .where(and(eq(s.devInboxMessage.event, "job.problem"), eq(s.devInboxMessage.toLoginId, phoneOnly.id)));
      expect(message).toMatchObject({ channel: "whatsapp", toAddress: phoneOnly.phone, language: "ms" });
      expect(message!.body).toContain("melaporkan masalah");
    } finally {
      await pg.db.update(s.login).set({ staffActive: false }).where(eq(s.login.id, phoneOnly.id));
    }
  });

  it("records it on the Job and tells the Branch's Front Desk and Manager", async () => {
    const job = await assignedJob();
    const photo = await uploadPhoto(job.id, "job_problem");
    const res = await reportProblem(job.id, { note: "  Deep scratch on the bonnet  ", photoIds: [photo.id] });
    expect(res.status).toBe(201);
    const reported = (await res.json()) as { id: string; note: string; photoIds: string[]; at: string };
    expect(reported).toEqual({
      id: expect.any(String),
      note: "Deep scratch on the bonnet",
      photoIds: [photo.id],
      at: myt(`${TODAY} 08:00`),
    });

    const [event] = await pg.db
      .select()
      .from(s.jobEvent)
      .where(and(eq(s.jobEvent.jobId, job.id), eq(s.jobEvent.kind, "problem")));
    expect(event).toMatchObject({
      id: reported.id,
      byLoginId: staff.detailer.id,
      data: { note: "Deep scratch on the bonnet", photoIds: [photo.id] },
    });
    expect(await auditFor(job.id)).toEqual([{ action: "job.problem", actor_login_id: staff.detailer.id }]);

    const told = await pg.db
      .select()
      .from(s.devInboxMessage)
      .where(eq(s.devInboxMessage.event, "job.problem"))
      .then((rows) => rows.filter((m) => m.body.includes(job.code)));
    expect(told.map((m) => m.toLoginId).sort()).toEqual([staff.desk.id, staff.manager.id].sort());
    for (const message of told) {
      expect(message.body).toContain("Deep scratch on the bonnet");
      expect(message.body).toContain("WXY 8812");
      expect(message.toCustomerId).toBeNull();
    }
  });

  it("takes a photo with no words, and says so in the message", async () => {
    const job = await assignedJob();
    const photo = await uploadPhoto(job.id, "job_problem");
    const res = await reportProblem(job.id, { photoIds: [photo.id] });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ note: "", photoIds: [photo.id] });
    const told = await pg.db.select().from(s.devInboxMessage).where(eq(s.devInboxMessage.event, "job.problem"));
    expect(told.find((m) => m.body.includes(job.code))!.body).toContain("see the photo");
  });

  it("stays open on the Job, the list and the Board until the counter marks it as handled", async () => {
    const job = await assignedJob();
    const reported = (await (await reportProblem(job.id, { note: "Dent" })).json()) as { id: string };
    const read = async (path: string) => {
      const res = await t.get("admin", path, { cookie: staff.desk.cookie });
      expect(res.status).toBe(200);
      return res.json();
    };
    const flags = async () => {
      const detail = (await read(`/api/admin/jobs/${job.id}`)) as { openProblems: { id: string; note: string }[] };
      const list = (await read(`/api/admin/jobs?branchId=${branchId}&problem=open&limit=100`)) as {
        jobs: { id: string; openProblem: boolean }[];
      };
      const board = (await read(`/api/admin/board?branchId=${branchId}&date=${TODAY}`)) as {
        bays: { items: { id: string; openProblem?: boolean }[] }[];
      };
      return {
        detail: detail.openProblems.map((p) => p.note),
        listed: list.jobs.some((j) => j.id === job.id && j.openProblem),
        board: board.bays.flatMap((b) => b.items).find((i) => i.id === job.id)?.openProblem,
      };
    };
    expect(await flags()).toEqual({ detail: ["Dent"], listed: true, board: true });

    const handle = (id: string, who: Who = staff.desk) =>
      t.post("admin", `/api/admin/jobs/${job.id}/problems/${id}/handled`, { cookie: who.cookie, body: {} });
    expect((await handle(reported.id, staff.detailer)).status).toBe(403);
    expect((await handle(reported.id, staff.otherDesk)).status).toBe(403);
    expect((await handle(uuid())).status).toBe(404);
    // twice at once is once
    const both = await Promise.all([handle(reported.id), handle(reported.id)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const events = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(events.filter((e) => e.kind === "problem_handled").map((e) => [e.byLoginId, e.data])).toEqual([
      [staff.desk.id, { problemId: reported.id }],
    ]);
    expect(await flags()).toEqual({ detail: [], listed: false, board: false });
  });

  it("takes only Problem photos of the same Job", async () => {
    const job = await assignedJob();
    const progress = await uploadPhoto(job.id, "job_progress");
    const other = await assignedJob();
    const elsewhere = await uploadPhoto(other.id, "job_problem");
    for (const photoId of [progress.id, elsewhere.id, uuid()]) {
      const res = await reportProblem(job.id, { note: "Dent", photoIds: [photoId] });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/unknown-photo");
    }
    expect((await reportProblem(job.id, { note: "Dent" })).status).toBe(201);
  });

  it("refuses a Job that's collected or cancelled", async () => {
    for (const step of ["collected", "cancelled"] as const) {
      const job = await assignedJob({ step });
      const res = await reportProblem(job.id, { note: "Dent" });
      expect(res.status, step).toBe(409);
      expect(await problemType(res)).toBe("/problems/job-closed");
    }
  });
});

describe("who is refused", () => {
  type Call = (
    id: string,
    who: { cookie?: string | undefined },
    site?: "admin" | "club",
  ) => Response | Promise<Response>;
  const calls: Record<string, Call> = {
    "one-step view": (id, who, site) => myJob(id, who, site),
    advance: (id, who, site) => advance(id, who, site),
    problem: (id, who, site) => reportProblem(id, { note: "Dent" }, who, site),
    "progress photo": (id, who, site = "admin") =>
      t.post(site, "/api/admin/uploads", {
        cookie: who.cookie,
        body: { purpose: "job_progress", ownerId: id, contentType: "image/jpeg", bytes: 1000 },
      }),
  };

  async function untouched(id: string) {
    expect((await jobRow(id)).step).toBe("in_progress");
    expect(await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, id))).toEqual([]);
    expect(await pg.db.select().from(s.upload).where(eq(s.upload.ownerId, id))).toEqual([]);
  }

  it("refuses an unassigned Detailer, another Branch, the wrong role and the actor's own Customer", async () => {
    const job = await assignedJob();
    const atOtherBranch = await assignedJob({ detailerId: movedDetailer.id });
    const own = await assignedJob({ detailerId: ownDetailer.id, customerId: ownDetailer.customerId });
    const refused: [string, Who, string][] = [
      ["a Detailer it isn't assigned to", staff.secondDetailer, job.id],
      ["another Branch's Front Desk", staff.otherDesk, job.id],
      ["another Branch's Manager", staff.otherManager, job.id],
      ["Sales", staff.sales, job.id],
      ["a Detailer of another Branch", movedDetailer, atOtherBranch.id],
      ["a Detailer whose own Customer it is", ownDetailer, own.id],
    ];
    for (const [name, call] of Object.entries(calls)) {
      for (const [who, cookie, id] of refused) {
        const res = await call(id, cookie);
        expect(res.status, `${name}: ${who}`).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
    for (const id of [job.id, atOtherBranch.id, own.id]) await untouched(id);

    // nor do those Jobs show in their My Jobs
    for (const who of [staff.secondDetailer, movedDetailer, ownDetailer]) {
      const res = await myJobs(who);
      expect(res.status).toBe(200);
      const { jobs } = (await res.json()) as { jobs: DetailerJob[] };
      for (const id of [job.id, atOtherBranch.id, own.id]) expect(jobs.map((j) => j.id)).not.toContain(id);
    }
    expect((await myJobs(staff.sales)).status).toBe(403);
    // the one-step view is only the assigned Detailer's, even for staff who see the Job elsewhere
    expect((await myJob(job.id, staff.desk)).status).toBe(403);
  });

  it("refuses the club site and no session", async () => {
    const job = await assignedJob();
    const member = await signInByOtp(t, pg.db);
    for (const [name, call] of Object.entries(calls)) {
      expect((await call(job.id, staff.detailer, "club")).status, name).toBe(403);
      expect((await call(job.id, member, "club")).status, name).toBe(403);
      expect((await call(job.id, {})).status, name).toBe(401);
      expect((await call(job.id, member)).status, name).toBe(401);
    }
    expect((await myJobs(staff.detailer, "club")).status).toBe(403);
    expect((await myJobs({})).status).toBe(401);
    await untouched(job.id);
  });

  it("rejects invalid input against the contract", async () => {
    const job = await assignedJob();
    const invalid = [
      await myJob("not-a-uuid", staff.detailer),
      await advance("not-a-uuid"),
      await reportProblem("not-a-uuid", { note: "Dent" }),
      await reportProblem(job.id, {}),
      await reportProblem(job.id, { photoIds: [] }),
      await reportProblem(job.id, { note: "   " }),
      await reportProblem(job.id, { note: "x".repeat(1001) }),
      await reportProblem(job.id, { note: "Dent", photoIds: ["nope"] }),
      await reportProblem(job.id, { note: "Dent", photoIds: Array.from({ length: 7 }, () => uuid()) }),
      await reportProblem(job.id, { note: "Dent", severity: "high" }),
    ];
    for (const res of invalid) expect(res.status).toBe(400);
    const missing = [
      await myJob(uuid(), staff.detailer),
      await advance(uuid()),
      await reportProblem(uuid(), { note: "Dent" }),
    ];
    for (const res of missing) expect(res.status).toBe(404);
    await untouched(job.id);
  });
});
