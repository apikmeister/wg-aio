import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { checkoutExpiry } from "../src/jobs/checkout.js";
import { MINUTE } from "../src/time.js";
import { authApp } from "./auth-support.js";
import { billingWorld, problemType } from "./billing.js";
import type { ClubCustomer } from "./billing.js";
import { useDb } from "./db.js";
import { SCHEDULER_KEY } from "./support.js";

// only the Member App and the scheduler here, so moving the clock doesn't sign staff out mid-file
const pg = useDb();
const t = authApp(pg, {}, (d) => ({ runDue: createDueRunner(pg.appPool, [checkoutExpiry(d)]) }));
const { goldPolishAndCoating, lockedRace } = billingWorld(pg, t);

type Cookie = { cookie?: string | undefined };
const json = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T;
const runDue = () => t.post("root", "/api/internal/run-due", { headers: { authorization: `Bearer ${SCHEDULER_KEY}` } });
const page = (id: string, who: Cookie) => t.get("club", `/api/club/checkouts/${id}`, { cookie: who.cookie });
const simulate = (id: string, who: Cookie) =>
  t.post("club", `/api/club/checkouts/${id}/simulate`, {
    cookie: who.cookie,
    body: { method: "duitnow_qr", outcome: "success" },
  });

const checkoutRow = async (id: string) =>
  (await pg.db.select().from(s.onlineCheckout).where(eq(s.onlineCheckout.id, id)))[0]!;
const holdRow = async (id: string) => (await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.id, id)))[0]!;
const spends = (customerId: string) =>
  pg.db
    .select()
    .from(s.pointsMovement)
    .where(and(eq(s.pointsMovement.customerId, customerId), eq(s.pointsMovement.type, "spend")));
const balancePayments = (jobId: string) =>
  pg.db
    .select()
    .from(s.payment)
    .where(and(eq(s.payment.jobId, jobId), eq(s.payment.kind, "balance")));

async function startOnline(jobId: string, m: ClubCustomer) {
  const res = await t.post("club", `/api/club/jobs/${jobId}/checkout`, { cookie: m.cookie, body: { points: 2000 } });
  expect(res.status).toBe(201);
  const { id } = await json<{ id: string }>(res);
  return { id, holdId: (await checkoutRow(id)).pointsHoldId! };
}

describe("a balance checkout's 15 minutes", () => {
  it("refuses payment once the Demo Clock passes them, and gives the Points back", async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job.id, m);
    t.advance(14 * MINUTE);
    expect(await json(await page(started.id, m))).toMatchObject({ status: "open", secondsLeft: 60 });

    t.advance(MINUTE);
    expect(await json(await page(started.id, m))).toMatchObject({ status: "expired", secondsLeft: 0 });
    const res = await simulate(started.id, m);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/checkout-expired");
    expect((await checkoutRow(started.id)).status).toBe("expired");
    expect((await holdRow(started.holdId)).status).toBe("released");
    expect(await spends(m.customerId)).toEqual([]);
    const bill = await t.get("club", `/api/club/jobs/${job.id}/bill`, { cookie: m.cookie });
    expect(await json(bill)).toMatchObject({ spendablePoints: 3460, amountDueSen: 89750 });
  });

  it("are swept by run-due when nobody comes back", async () => {
    const late = await goldPolishAndCoating();
    const lateCheckout = await startOnline(late.job.id, late.m);
    // a hold left behind without its checkout
    const [stray] = await pg.db
      .insert(s.pointsHold)
      .values({
        customerId: late.m.customerId,
        points: 100,
        expiresAt: new Date(t.now().getTime() + 5 * MINUTE),
        status: "held",
      })
      .returning();
    t.advance(10 * MINUTE);
    const live = await goldPolishAndCoating();
    const liveCheckout = await startOnline(live.job.id, live.m);

    t.advance(6 * MINUTE);
    expect((await runDue()).status).toBe(200);
    expect((await checkoutRow(lateCheckout.id)).status).toBe("expired");
    expect((await holdRow(lateCheckout.holdId)).status).toBe("released");
    expect((await holdRow(stray!.id)).status).toBe("released");
    expect((await checkoutRow(liveCheckout.id)).status).toBe("open");
    expect((await holdRow(liveCheckout.holdId)).status).toBe("held");
  });

  it("lets a payment that got in first win over the sweep", { timeout: 20_000 }, async () => {
    const { m, job } = await goldPolishAndCoating();
    const started = await startOnline(job.id, m);
    t.advance(14 * MINUTE);
    const [paid, swept] = await lockedRace(
      started.id,
      [
        () => simulate(started.id, m),
        () => {
          t.advance(2 * MINUTE);
          return runDue();
        },
      ],
      "online_checkout",
    );
    expect(paid!.status).toBe(200);
    expect(await json(paid!)).toMatchObject({ outcome: "succeeded" });
    expect(swept!.status).toBe(200);
    expect((await checkoutRow(started.id)).status).toBe("succeeded");
    expect((await holdRow(started.holdId)).status).toBe("spent");
    expect(await spends(m.customerId)).toHaveLength(1);
    expect(await balancePayments(job.id)).toHaveLength(1);
  });
});
