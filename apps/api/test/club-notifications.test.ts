import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { NotificationPage } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld } from "./billing.js";
import type { ClubCustomer } from "./billing.js";
import { clubTools } from "./club-support.js";
import { useDb } from "./db.js";

const pg = useDb();
const t = authApp(pg);
const { staff, ownManager, makeClubCustomer, makeJob } = billingWorld(pg, t);
const { mergeInto } = clubTools(t, pg);

type Page = z.infer<typeof NotificationPage>;

const bell = async (who: Cookie, query = "") => {
  const res = await t.get("club", `/api/club/notifications${query}`, { cookie: who.cookie });
  expect(res.status, query).toBe(200);
  return json<Page>(res);
};
const markRead = (who: Cookie, id: string, site: "club" | "admin" = "club") =>
  t.post(site, `/api/club/notifications/${id}/read`, { cookie: who.cookie });
const readAll = (who: Cookie, site: "club" | "admin" = "club") =>
  t.post(site, "/api/club/notifications/read-all", { cookie: who.cookie });

// a Ready Fine Polish + Ceramic Coating, RM1,050 with RM100 already paid, settled at the counter and collected
async function collectJob(m: ClubCustomer) {
  const job = await makeJob({ customerId: m.customerId, step: "ready" });
  const bill = await t.get("admin", `/api/admin/jobs/${job.id}/bill`, { cookie: staff.desk.cookie });
  const due = (await json<{ bill: { amountDueSen: number } }>(bill)).bill.amountDueSen;
  await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
    cookie: staff.desk.cookie,
    body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: due }] },
  });
  expect((await t.post("admin", `/api/admin/jobs/${job.id}/collect`, { cookie: staff.desk.cookie })).status).toBe(200);
  return job;
}

// what the rest of the app leaves on the bell, written straight in, oldest first
async function notify(m: ClubCustomer, ...rows: { event: string; params: Record<string, unknown> }[]) {
  const made = [];
  for (const row of rows) {
    const [n] = await pg.db
      .insert(s.notification)
      .values({ customerId: m.customerId, ...row })
      .returning();
    made.push(n!);
  }
  return made;
}

describe("the bell", () => {
  it("shows what the Customer was told, in their message language, with the unread count", async () => {
    const m = await makeClubCustomer("ms");
    await collectJob(m);
    expect(await bell(m)).toEqual({
      notifications: [
        {
          id: expect.any(String),
          event: "points.earned",
          text: "Anda memperoleh 1,050 Mata, boleh digunakan mulai 19/12/2026 08:00.",
          target: { type: "points", id: null },
          createdAt: expect.any(String),
          readAt: null,
        },
      ],
      unread: 1,
      language: "ms",
      nextCursor: null,
    });
  });

  it("writes each kind of message from what was saved with it, and links to what it's about", async () => {
    const m = await makeClubCustomer();
    const bookingId = "0193b6c0-0000-7000-8000-000000000001";
    const jobId = "0193b6c0-0000-7000-8000-000000000002";
    await notify(
      m,
      {
        event: "booking.confirmed",
        params: { bookingId, code: "B1234", branch: { en: "Cheras" }, start: "2026-12-20T02:00:00.000Z" },
      },
      { event: "agreed_work.approve", params: { jobId, code: "J5678", totalSen: 125000, bookedTotalSen: 105000 } },
      { event: "tier.change", params: { from: "silver", to: "gold", reason: "qualifying_up" } },
      { event: "something.new", params: {} },
    );
    const texts = (await bell(m)).notifications.map((n) => [n.event, n.text, n.target]);
    expect(texts).toEqual([
      ["something.new", "You have a new update.", null],
      ["tier.change", "Your WG Club Tier is now Gold.", { type: "tier", id: null }],
      [
        "agreed_work.approve",
        "Job J5678 needs your approval: the new total is RM1,250.00, up from RM1,050.00.",
        { type: "job", id: jobId },
      ],
      [
        "booking.confirmed",
        "Booking B1234 is confirmed for 20/12/2026 10:00 at Cheras.",
        { type: "booking", id: bookingId },
      ],
    ]);
  });

  it("pages newest first, the unread count always covering them all", async () => {
    const m = await makeClubCustomer();
    const made = await notify(
      m,
      ...Array.from({ length: 5 }, (_, i) => ({ event: "job.ready", params: { jobId: null, code: `J${i}` } })),
    );
    const first = await bell(m, "?limit=2");
    const second = await bell(m, `?limit=2&cursor=${first.nextCursor}`);
    const third = await bell(m, `?limit=2&cursor=${second.nextCursor}`);
    expect(third.nextCursor).toBeNull();
    const ids = [first, second, third].flatMap((p) => p.notifications.map((n) => n.id));
    expect(ids).toEqual(made.map((n) => n.id).reverse());
    expect([first.unread, second.unread, third.unread]).toEqual([5, 5, 5]);
    expect(first.notifications[0]!.text).toBe("Job J4 is ready for collection.");

    const bad = await t.get("club", "/api/club/notifications?cursor=nonsense", { cookie: m.cookie });
    expect(bad.status).toBe(400);
  });

  it("marks one as read, once, and then all of them", async () => {
    const m = await makeClubCustomer();
    const [a, b] = await notify(
      m,
      { event: "job.ready", params: { code: "J1" } },
      { event: "job.ready", params: { code: "J2" } },
    );
    expect((await markRead(m, a!.id)).status).toBe(204);
    const once = await bell(m);
    expect(once.unread).toBe(1);
    const readAt = once.notifications.find((n) => n.id === a!.id)!.readAt;
    expect(readAt).toEqual(expect.any(String));

    expect((await markRead(m, a!.id)).status).toBe(204);
    expect((await bell(m)).notifications.find((n) => n.id === a!.id)!.readAt).toBe(readAt);

    expect((await readAll(m)).status).toBe(204);
    const all = await bell(m);
    expect(all.unread).toBe(0);
    expect(all.notifications.find((n) => n.id === b!.id)!.readAt).toEqual(expect.any(String));
  });

  it("never shows or touches another Customer's notifications", async () => {
    const a = await makeClubCustomer();
    const b = await makeClubCustomer();
    const [theirs] = await notify(b, { event: "job.ready", params: { code: "J9" } });
    expect((await bell(a)).notifications).toEqual([]);
    expect((await markRead(a, theirs!.id)).status).toBe(404);
    expect((await markRead(a, "0193b6c0-0000-7000-8000-000000000000")).status).toBe(404);
    expect((await readAll(a)).status).toBe(204);
    expect((await bell(b)).unread).toBe(1);
  });

  it("rejects bad input against the contract", async () => {
    const m = await makeClubCustomer();
    for (const query of ["?limit=0", "?limit=101", "?limit=two", `?customerId=${m.customerId}`]) {
      const res = await t.get("club", `/api/club/notifications${query}`, { cookie: m.cookie });
      expect(res.status, query).toBe(400);
    }
    expect((await markRead(m, "not-an-id")).status).toBe(400);
    const res = await t.post("club", `/api/club/notifications/read-all?customerId=${m.customerId}`, {
      cookie: m.cookie,
    });
    expect(res.status).toBe(400);
  });

  it("is refused with no session, on the admin site and to a Staff session, even one linked to a Customer", async () => {
    const m = await makeClubCustomer();
    const [n] = await notify(m, { event: "job.ready", params: { code: "J1" } });
    const nobody = { cookie: undefined };
    for (const who of [nobody, staff.owner, ownManager]) {
      expect((await t.get("club", "/api/club/notifications", { cookie: who.cookie })).status).toBe(401);
      expect((await markRead(who, n!.id)).status).toBe(401);
      expect((await readAll(who)).status).toBe(401);
    }
    expect((await t.get("admin", "/api/club/notifications", { cookie: m.cookie })).status).toBe(403);
    expect((await markRead(m, n!.id, "admin")).status).toBe(403);
    expect((await readAll(m, "admin")).status).toBe(403);
    expect((await bell(m)).unread).toBe(1);
  });

  it("is refused to a record merged into another, and leaves its bell as it was", async () => {
    const kept = await makeClubCustomer();
    const merged = await makeClubCustomer();
    const [n] = await notify(merged, { event: "job.ready", params: { code: "J1" } });
    await mergeInto(kept.customerId, merged.customerId);
    expect((await t.get("club", "/api/club/notifications", { cookie: merged.cookie })).status).toBe(401);
    expect((await markRead(merged, n!.id)).status).toBe(401);
    expect((await readAll(merged)).status).toBe(401);
    const [row] = await pg.db.select().from(s.notification).where(eq(s.notification.id, n!.id));
    expect(row!.readAt).toBeNull();
  });
});
