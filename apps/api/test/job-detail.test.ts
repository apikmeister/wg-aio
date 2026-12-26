import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff } from "./auth-support.js";
import { billingWorld, myt, problemType, TODAY } from "./billing.js";
import type { Who } from "./billing.js";
import { useDb } from "./db.js";

const pg = useDb();
const t = authApp(pg);
const { ids, staff, ownManager, lines, makeClubCustomer, makeJob, afterPhoto } = billingWorld(pg, t);

const PIN = "111111";
let noPinManager: { id: string };
beforeAll(async () => {
  const pinHash = await hashPassword(PIN);
  for (const who of [staff.manager, staff.owner, staff.otherManager]) {
    await pg.db.update(s.login).set({ pinHash }).where(eq(s.login.id, who.id));
  }
  await pg.db.update(s.login).set({ staffDisplayName: "Amir" }).where(eq(s.login.id, staff.detailer.id));
  await pg.db.update(s.login).set({ staffDisplayName: "Siew Ling" }).where(eq(s.login.id, staff.manager.id));
  await pg.db.update(s.login).set({ staffDisplayName: "Nadia" }).where(eq(s.login.id, staff.desk.id));
  noPinManager = await makeStaff(pg.db, "branch_manager", ids.branch, { staffDisplayName: "No PIN yet" });
});

type Cookie = { cookie?: string | undefined };
const read = (id: string, who: Cookie = staff.manager, site: "admin" | "club" = "admin") =>
  t.get(site, `/api/admin/jobs/${id}`, { cookie: who.cookie });

async function event(jobId: string, by: Who | null, at: string, kind: string, data: Record<string, unknown>) {
  await pg.db.insert(s.jobEvent).values({
    jobId,
    byLoginId: by?.id ?? null,
    at: new Date(myt(`${TODAY} ${at}`)),
    kind: kind as "step",
    data,
  });
}

// checked in at 06:04, assigned, extended an hour, at QC, then passed by the manager
async function storyJob() {
  const m = await makeClubCustomer("en", "gold");
  await pg.db.update(s.customer).set({ name: "Ahmad Rizal" }).where(eq(s.customer.id, m.customerId));
  const job = await makeJob({ customerId: m.customerId, step: "qc" });
  await event(job.id, staff.desk, "06:04", "step", { step: "checked_in" });
  await event(job.id, staff.desk, "06:10", "assign", { detailerLoginId: staff.detailer.id });
  await event(job.id, staff.desk, "06:10", "step", { step: "in_progress" });
  await event(job.id, staff.manager, "06:40", "extend", {
    steps: 2,
    from: myt(`${TODAY} 07:30`),
    to: myt(`${TODAY} 08:30`),
  });
  await event(job.id, null, "06:41", "extend", { action: "auto_move", bookingId: uuid() });
  await event(job.id, staff.detailer, "07:20", "step", { step: "qc" });

  // v1 was replaced by v2 with a custom line
  await pg.db.update(s.agreedWork).set({ status: "superseded" }).where(eq(s.agreedWork.jobId, job.id));
  const work = [lines.polish(), lines.coating(), lines.custom(8100)];
  const [v2] = await pg.db
    .insert(s.agreedWork)
    .values({ jobId: job.id, version: 2, status: "agreed", totalSen: 113100, approval: "in_person" })
    .returning();
  await pg.db.insert(s.agreedWorkLine).values(work.map((l) => ({ ...l, agreedWorkId: v2!.id, durationMin: 60 })));

  const before = uuid();
  await pg.db.insert(s.photo).values({
    id: before,
    purpose: "job_before",
    ownerId: job.id,
    objectKey: `clean/${before}.webp`,
    width: 64,
    height: 64,
    uploadedByLoginId: staff.desk.id,
  });
  const after = await afterPhoto(job.id);
  await event(job.id, staff.manager, "07:25", "photo", { photoId: after, purpose: "job_after" });
  const passed = await t.post("admin", `/api/admin/jobs/${job.id}/qc`, {
    cookie: staff.manager.cookie,
    body: { result: "pass", note: "Looks great" },
  });
  expect(passed.status).toBe(200);
  return { m, job, before, after };
}

describe("GET /api/admin/jobs/{id}", () => {
  it("shows staff the steps, Detailer, extensions, photos, Agreed Work versions and the timeline", async () => {
    const { job, before, after } = await storyJob();
    const res = await read(job.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;

    expect(body).toMatchObject({
      id: job.id,
      code: job.code,
      step: "ready",
      branch: { id: ids.branch },
      customer: { id: job.customerId, name: "Ahmad Rizal" },
      vehicle: { plate: "WXY 8812", make: "Honda", model: "Civic FE" },
      sizeClass: "M",
      mileageKm: 42000,
      detailer: { id: staff.detailer.id, name: "Amir" },
      steps: [
        { step: "checked_in", at: myt(`${TODAY} 06:04`) },
        { step: "in_progress", at: myt(`${TODAY} 06:10`) },
        { step: "qc", at: myt(`${TODAY} 07:20`) },
        { step: "ready", at: expect.any(String) },
      ],
      extensions: [
        {
          steps: 2,
          to: myt(`${TODAY} 08:30`),
          at: myt(`${TODAY} 06:40`),
          by: { id: staff.manager.id, name: "Siew Ling" },
        },
      ],
      photos: [
        { id: before, purpose: "job_before", url: expect.stringContaining(`clean/${before}.webp`) },
        { id: after, purpose: "job_after", url: expect.stringContaining(`clean/${after}.webp`) },
      ],
    });
    // links last 5 minutes
    const photos = body.photos as { url: string; expiresAt: string }[];
    expect(photos[0]!.url).toContain("X-Amz-Expires=300");
    expect(photos[0]!.expiresAt).toBe(new Date(t.now().getTime() + 5 * 60_000).toISOString());

    const versions = body.agreedWork as { version: number; status: string; totalSen: number; lines: unknown[] }[];
    expect(versions.map((v) => [v.version, v.status, v.totalSen, v.lines.length])).toEqual([
      [2, "agreed", 113100, 3],
      [1, "superseded", 105000, 2],
    ]);

    const timeline = body.timeline as { kind: string; by: { name: string } | null }[];
    expect(timeline.map((e) => [e.kind, e.by?.name ?? null])).toEqual([
      ["step", "Nadia"],
      ["assign", "Nadia"],
      ["step", "Nadia"],
      ["extend", "Siew Ling"],
      ["extend", null],
      ["step", "Amir"],
      ["photo", "Siew Ling"],
      ["qc_pass", "Siew Ling"],
      ["step", "Siew Ling"],
    ]);
    expect(timeline[1]).toMatchObject({ detailer: { id: staff.detailer.id, name: "Amir" } });
    expect(timeline[6]).toMatchObject({ photo: "job_after" });
    expect(timeline[7]).toMatchObject({ note: "Looks great" });
    expect(timeline[8]).toMatchObject({ step: "ready" });
  });

  it("tells the Customer's yes at the counter from one in the app", async () => {
    const m = await makeClubCustomer("en", "gold");
    const job = await makeJob({ customerId: m.customerId, step: "in_progress" });
    const work = (at: string, data: Record<string, unknown>) => event(job.id, staff.desk, at, "agreed_work", data);
    await work("06:01", { action: "sent", version: 1, mode: "confirmed_in_person" });
    await work("06:02", { action: "agree", version: 1, approval: "price_down" });
    await work("06:03", { action: "sent", version: 2, mode: "send" });
    await work("06:04", { action: "agree", version: 2, approval: "in_app" });
    await work("06:05", { action: "sent", version: 3, mode: "send" });
    await work("06:06", { action: "agree", version: 3, approval: "price_down" });
    const { timeline } = (await (await read(job.id)).json()) as { timeline: { agreedWork: unknown }[] };
    expect(timeline.map((e) => e.agreedWork)).toEqual([
      { action: "agree", version: 1, approval: "in_person" },
      { action: "sent", version: 2, approval: null },
      { action: "agree", version: 2, approval: "in_app" },
      { action: "agree", version: 3, approval: "price_down" },
    ]);
  });

  it("lists the payments with what a void needs, the voided ones too", async () => {
    const { job } = await storyJob();
    const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
      cookie: staff.desk.cookie,
      body: {
        points: 0,
        payments: [
          { method: "duitnow_qr", amountSen: 50000 },
          { method: "credit_card", amountSen: 47850 },
        ],
      },
    });
    expect(paid.status).toBe(201);
    const [first] = ((await paid.json()) as { payments: { id: string }[] }).payments;
    const voided = await t.post("admin", `/api/admin/payments/${first!.id}/void`, {
      cookie: staff.desk.cookie,
      body: { approverLoginId: staff.manager.id, pin: PIN, reason: "Wrong method" },
    });
    expect(voided.status).toBe(200);

    const body = (await (await read(job.id, staff.desk)).json()) as { payments: unknown[] };
    expect(body.payments).toEqual([
      expect.objectContaining({ kind: "deposit", channel: "online", amountSen: 10000, status: "succeeded" }),
      expect.objectContaining({
        id: first!.id,
        kind: "balance",
        method: "duitnow_qr",
        amountSen: 50000,
        status: "voided",
        voidReason: "Wrong method",
      }),
      expect.objectContaining({ kind: "balance", method: "credit_card", amountSen: 47850, status: "succeeded" }),
    ]);
  });

  it("says what's still to pay once Ready, so Collect can wait for it", async () => {
    const before = await makeJob({ step: "qc" });
    expect(await (await read(before.id)).json()).toMatchObject({ amountDueSen: null });

    const { job } = await storyJob();
    expect(await (await read(job.id)).json()).toMatchObject({ amountDueSen: 97850 });
    const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
      cookie: staff.desk.cookie,
      body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: 97850 }] },
    });
    expect(paid.status).toBe(201);
    expect(await (await read(job.id)).json()).toMatchObject({ amountDueSen: 0 });
  });

  it("names the managers whose PIN can approve a void here, and what this actor may do", async () => {
    const { job } = await storyJob();
    const asDesk = (await (await read(job.id, staff.desk)).json()) as Record<string, unknown>;
    const approvers = asDesk.approvers as { id: string; name: string }[];
    expect(approvers.map((a) => a.id).sort()).toEqual([staff.manager.id, staff.owner.id].sort());
    expect(approvers.map((a) => a.id)).not.toContain(noPinManager.id);
    expect(approvers.map((a) => a.id)).not.toContain(staff.otherManager.id);
    expect(asDesk.can).toEqual({
      qc: false,
      // Front Desk assigns only at check-in
      assign: false,
      extend: true,
      handleProblem: true,
      checkout: true,
      voidPayment: true,
      collect: true,
    });
    expect(asDesk.detailers).toEqual([]);

    const asManager = (await (await read(job.id, staff.manager)).json()) as Record<string, unknown>;
    expect(asManager.can).toMatchObject({ qc: true, assign: true });
    expect(asManager.detailers).toEqual([{ id: staff.detailer.id, name: "Amir" }]);
    const asOwner = await read(job.id, staff.owner);
    expect(asOwner.status).toBe(200);
    expect(((await asOwner.json()) as Record<string, unknown>).can).toMatchObject({ qc: true });
  });

  it("never sends the Customer's phone", async () => {
    const { m, job } = await storyJob();
    const text = await (await read(job.id, staff.desk)).text();
    expect(text).not.toContain(m.phone);
    expect(text).not.toContain(m.phone.slice(3));
    const body = JSON.parse(text) as { customer: unknown };
    expect(body.customer).toEqual({ id: job.customerId, name: "Ahmad Rizal" });
  });

  it("refuses a Detailer, Sales, another Branch, staff whose own Customer it is, and the club site", async () => {
    const { m, job } = await storyJob();
    const own = await makeJob({ customerId: ownManager.customerId, step: "qc" });
    const refused: [string, Cookie, string][] = [
      ["the assigned Detailer", staff.detailer, job.id],
      ["Sales", staff.sales, job.id],
      ["another Branch's Manager", staff.otherManager, job.id],
      ["a Manager whose own Customer it is", ownManager, own.id],
    ];
    for (const [who, actor, id] of refused) {
      const res = await read(id, actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    expect((await read(job.id, m, "club")).status).toBe(403);
    expect((await read(job.id, staff.desk, "club")).status).toBe(403);
    expect((await read(job.id, {})).status).toBe(401);
    const missing = await read(uuid(), staff.owner);
    expect(missing.status).toBe(404);
  });
});

describe("a locked Manager PIN", () => {
  it("says how long to wait", async () => {
    const { job } = await storyJob();
    const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
      cookie: staff.desk.cookie,
      body: { points: 0, payments: [{ method: "debit_card", amountSen: 97850 }] },
    });
    const [payment] = ((await paid.json()) as { payments: { id: string }[] }).payments;
    const locked = await makeStaff(pg.db, "branch_manager", ids.branch, {
      pinHash: await hashPassword(PIN),
      pinLockedUntil: new Date(t.now().getTime() + 10 * 60_000),
    });
    const res = await t.post("admin", `/api/admin/payments/${payment!.id}/void`, {
      cookie: staff.desk.cookie,
      body: { approverLoginId: locked.id, pin: PIN, reason: "Wrong card" },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ type: "/problems/pin-locked", retryAfterSeconds: 600 });
  });
});

describe("the bill", () => {
  it("says how Points are spent, so no screen has to know", async () => {
    const { m, job } = await storyJob();
    const rule = { step: 20, min: 100, senPerPoint: 5 };
    const admin = await t.get("admin", `/api/admin/jobs/${job.id}/bill`, { cookie: staff.desk.cookie });
    expect(((await admin.json()) as { bill: unknown }).bill).toMatchObject({ pointsRule: rule });
    const club = await t.get("club", `/api/club/jobs/${job.id}/bill`, { cookie: m.cookie });
    expect(await club.json()).toMatchObject({ pointsRule: rule });
  });
});
