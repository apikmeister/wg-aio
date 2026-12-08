import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { MergePreview } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { authApp, json, MINUTE } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, NOW, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { makeCustomer } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
const { staff, ownManager, makeClubCustomer, makeJob, giveLots, giveVoucher } = billingWorld(pg, t);

type Preview = z.infer<typeof MergePreview>;

const preview = (survivorId: string, otherId: string, who: Cookie = staff.manager) =>
  t.get("admin", `/api/admin/customers/merge-preview?survivorId=${survivorId}&otherId=${otherId}`, {
    cookie: who.cookie,
  });
const previewed = async (survivorId: string, otherId: string, who: Cookie = staff.manager) => {
  const res = await preview(survivorId, otherId, who);
  expect(res.status).toBe(200);
  return json<Preview>(res);
};

// a hold from an online checkout that hasn't run out
async function holdPoints(customerId: string, lotId: string) {
  const [hold] = await pg.db
    .insert(s.pointsHold)
    .values({ customerId, points: 100, expiresAt: new Date(NOW.getTime() + 15 * MINUTE), status: "held" })
    .returning();
  await pg.db.insert(s.pointsHoldLot).values({ holdId: hold!.id, lotId, points: 100 });
}

async function openRefund(jobId: string) {
  await pg.db.insert(s.refundRequest).values({
    jobId,
    amountSen: 5000,
    isFull: false,
    reason: "Swirl marks left on the bonnet",
    raisedByLoginId: staff.manager.id,
    status: "open",
  });
}

describe("previewing a merge", () => {
  it("lists what moves from the other record and what happens to the Logins", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    await makeJob({ customerId: other.customerId, step: "collected" });
    await giveLots(other.customerId, [
      { points: 700, expires: "2028-01-03" },
      { points: 300, expires: "2027-06-01" },
      { points: 200, expires: "2028-01-03", status: "pending" },
    ]);
    await giveVoucher(other.customerId, { covers: { valueSen: 2000 } });

    expect(await previewed(kept.customerId, other.customerId)).toEqual({
      survivor: { id: kept.customerId, name: "", phone: `+60 11-•••• ${kept.phone.slice(-4)}`, tier: "silver" },
      other: { id: other.customerId, name: "", phone: `+60 11-•••• ${other.phone.slice(-4)}`, tier: "silver" },
      moves: {
        vehicles: 1,
        bookings: 1,
        jobs: 1,
        vouchers: 1,
        lots: 3,
        points: 1000,
        pendingPoints: 200,
        debt: 0,
        login: "disable_other",
        emailMoves: false,
      },
      blockers: [],
    });
  });

  it("says which Login moves when only the other record has one", async () => {
    const kept = await makeCustomer(pg.db);
    const other = await makeClubCustomer();
    expect((await previewed(kept.id, other.customerId)).moves).toMatchObject({ login: "move_other" });
    expect((await previewed(other.customerId, kept.id)).moves).toMatchObject({ login: "none" });
  });

  it("names the blockers: a hold on the other record, an open Refund Request on either, a record already merged", async () => {
    const kept = await makeClubCustomer();
    const other = await makeClubCustomer();
    const [lot] = await giveLots(other.customerId, [{ points: 500, expires: "2028-01-03" }]);
    await holdPoints(other.customerId, lot!);
    const job = await makeJob({ customerId: kept.customerId, step: "collected" });
    await openRefund(job.id);
    const p = await previewed(kept.customerId, other.customerId);
    expect(p.blockers).toEqual([
      { reason: "points_on_hold", customerId: other.customerId },
      { reason: "refund_open", customerId: kept.customerId },
    ]);

    // a hold on the record that's kept doesn't block
    expect((await previewed(other.customerId, kept.customerId)).blockers).toEqual([
      { reason: "refund_open", customerId: kept.customerId },
    ]);

    const merged = await makeCustomer(pg.db, { mergedIntoId: kept.customerId });
    const fresh = await makeCustomer(pg.db);
    expect((await previewed(fresh.id, merged.id)).blockers).toEqual([
      { reason: "already_merged", customerId: merged.id },
    ]);
  });
});

describe("preview refusals", () => {
  it("is refused to Front Desk, Detailers and Sales", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    for (const who of [staff.desk, staff.detailer, staff.sales]) {
      const res = await preview(a.id, b.id, who);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    // Customers are shared, so a Branch Manager of any Branch and the Owner may
    expect((await preview(a.id, b.id, staff.otherManager)).status).toBe(200);
    expect((await preview(a.id, b.id, staff.owner)).status).toBe(200);
  });

  it("refuses when either record is the actor's own linked Customer", async () => {
    const other = await makeCustomer(pg.db);
    for (const [survivorId, otherId] of [
      [ownManager.customerId, other.id],
      [other.id, ownManager.customerId],
    ] as const) {
      const res = await preview(survivorId, otherId, ownManager);
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
  });

  it("is only on the admin site, with an admin session", async () => {
    const [a, b] = [await makeCustomer(pg.db), await makeCustomer(pg.db)];
    const path = `/api/admin/customers/merge-preview?survivorId=${a.id}&otherId=${b.id}`;
    for (const site of ["club", "root"] as const) {
      expect((await t.get(site, path, { cookie: staff.owner.cookie })).status, site).toBe(403);
    }
    const m = await makeClubCustomer();
    expect((await preview(a.id, b.id, m)).status).toBe(401);
    expect((await preview(a.id, b.id, {})).status).toBe(401);
  });

  it("answers 404 for a record that isn't there, and rejects invalid input", async () => {
    const a = await makeCustomer(pg.db);
    expect((await preview(a.id, "0190a000-0000-7000-8000-000000000000")).status).toBe(404);
    for (const query of [
      "",
      `survivorId=${a.id}`,
      `survivorId=${a.id}&otherId=${a.id}`,
      `survivorId=x&otherId=${a.id}`,
    ]) {
      const res = await t.get("admin", `/api/admin/customers/merge-preview?${query}`, { cookie: staff.manager.cookie });
      expect(res.status, query).toBe(400);
    }
  });
});
