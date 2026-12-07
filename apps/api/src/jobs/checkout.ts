import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { ONLINE_METHODS } from "@wg/contract";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { customer, job, onlineCheckout, pointsHold, pointsHoldLot } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";
import { SEN_PER_POINT, spendableStep } from "../points.js";
import { MINUTE } from "../time.js";
import { amountDue, leftBeforePoints, loadBill } from "./bill.js";
import type { Bill } from "./bill.js";
import { Conflict } from "./change.js";
import type { Acting, Writer } from "./change.js";
import { insertBalancePayment, pickLots, spendOnJob, useVoucher } from "./pay.js";
import type { Taken } from "./pay.js";

const HOLD_MS = 15 * MINUTE;

export type Choice = { voucherId?: string | undefined; points: number };
type JobRow = typeof job.$inferSelect;
type Checkout = typeof onlineCheckout.$inferSelect;
type OnlineMethod = (typeof ONLINE_METHODS)[number];

// open checkouts end, and their Points go back
async function endCheckouts(tx: Writer, which: SQL | undefined) {
  const ended = await tx
    .update(onlineCheckout)
    .set({ status: "expired" })
    .where(and(which, eq(onlineCheckout.status, "open")))
    .returning({ holdId: onlineCheckout.pointsHoldId });
  const holds = ended.flatMap((e) => (e.holdId ? [e.holdId] : []));
  if (holds.length) {
    await tx
      .update(pointsHold)
      .set({ status: "released" })
      .where(and(inArray(pointsHold.id, holds), eq(pointsHold.status, "held")));
  }
}

// a reopened bill, or one paid at the counter, starts over
export const endOpenCheckout = (tx: Writer, jobId: string) => endCheckouts(tx, eq(onlineCheckout.jobId, jobId));

export const expireCheckout = (tx: Writer, id: string) => endCheckouts(tx, eq(onlineCheckout.id, id));

// balance checkouts past their 15 minutes, and any hold left behind, so expiry can trust the hold status
export function checkoutExpiry({ db, clock }: { db: Db; clock: Clock }): DueJob {
  return {
    name: "checkout expiry",
    async run() {
      const now = await clock.now();
      await db.transaction(async (tx) => {
        await endCheckouts(tx, and(eq(onlineCheckout.purpose, "job_balance"), lte(onlineCheckout.expiresAt, now)));
        await tx
          .update(pointsHold)
          .set({ status: "released" })
          .where(and(eq(pointsHold.status, "held"), lte(pointsHold.expiresAt, now)));
      });
    },
  };
}

// the Customer's row first, as every Points change does, then the Job, which must still be Ready
export async function lockForPaying(tx: Writer, { id, customerId }: Pick<JobRow, "id" | "customerId">, now: Date) {
  const [me] = await tx.select().from(customer).where(eq(customer.id, customerId)).for("update");
  const [current] = await tx.select().from(job).where(eq(job.id, id)).for("update");
  if (current!.step !== "ready") throw new Conflict("job-not-ready");
  await endOpenCheckout(tx, id);
  const bill = await loadBill(tx, current!, now);
  if (leftBeforePoints(bill) === 0) throw new Conflict("nothing-due");
  return { balance: me!.pointsBalance, bill };
}

// the Voucher and Points rules, the same online and at the counter
export function priceChoice(bill: Bill, balance: number, { voucherId, points }: Choice) {
  if (!spendableStep(points)) throw new Conflict("points-steps");
  let voucherSen = 0;
  if (voucherId) {
    if (bill.voucherUsed) throw new Conflict("voucher-already-used");
    const chosen = bill.vouchers.find((v) => v.id === voucherId);
    if (!chosen) throw new Conflict("voucher-not-usable");
    voucherSen = chosen.valueSen;
  }
  if (points > 0) {
    if (balance < 0) throw new Conflict("points-debt");
    if (points > bill.spendablePoints) throw new Conflict("not-enough-points");
    if (points * SEN_PER_POINT > leftBeforePoints(bill, voucherSen)) throw new Conflict("points-over-bill");
  }
  return { voucherSen, amountSen: amountDue(bill, voucherSen, points) };
}

// no hold: the Points come straight off the soonest-expiring Lots
export async function spendChoice(
  tx: Writer,
  bill: Bill,
  { voucherId, points }: Choice,
  voucherSen: number,
  acting: Acting,
) {
  const paying = { bill, ...acting };
  const taken = await pickLots(tx, bill.job.customerId, points, acting.now);
  await spendOnJob(tx, paying, taken, `spend:${randomUUID()}`);
  if (voucherId) await useVoucher(tx, paying, voucherId, voucherSen);
  return paying;
}

// holds the Points and opens the payment page for what's left, or spends them now if nothing is left
export async function startCheckout(
  tx: Writer,
  row: Pick<JobRow, "id" | "customerId">,
  choice: Choice,
  acting: Acting,
) {
  const { now, record } = acting;
  const { balance, bill } = await lockForPaying(tx, row, now);
  const { voucherSen, amountSen } = priceChoice(bill, balance, choice);
  if (amountSen === 0) {
    await spendChoice(tx, bill, choice, voucherSen, acting);
    return { checkout: null, bill, voucherSen };
  }

  const expiresAt = new Date(now.getTime() + HOLD_MS);
  let holdId: string | null = null;
  let held: Taken[] = [];
  if (choice.points > 0) {
    held = await pickLots(tx, row.customerId, choice.points, now);
    const [hold] = await tx
      .insert(pointsHold)
      .values({ customerId: row.customerId, points: choice.points, expiresAt, status: "held" })
      .returning();
    holdId = hold!.id;
    await tx.insert(pointsHoldLot).values(held.map((h) => ({ holdId: hold!.id, ...h })));
  }
  const voucherId = choice.voucherId ?? null;
  const [checkout] = await tx
    .insert(onlineCheckout)
    .values({
      purpose: "job_balance",
      jobId: row.id,
      amountSen,
      pointsHoldId: holdId,
      voucherId,
      expiresAt,
      status: "open",
    })
    .returning();
  await record(
    {
      action: "checkout.start",
      targetType: "online_checkout",
      targetId: checkout!.id,
      after: {
        jobId: row.id,
        amountSen,
        points: choice.points,
        voucherId,
        voucherSen,
        pointsHoldId: holdId,
        lots: held,
      },
    },
    tx,
  );
  return { checkout: checkout!, bill, voucherSen };
}

const stillOpen = (id: string, now: Date) =>
  and(eq(onlineCheckout.id, id), eq(onlineCheckout.status, "open"), gt(onlineCheckout.expiresAt, now));

// the payment page went through: the held Points are spent, the Voucher used and the money recorded
export async function payBalanceOnline(tx: Writer, checkout: Checkout, method: OnlineMethod, acting: Acting) {
  const [current] = await tx.select().from(job).where(eq(job.id, checkout.jobId!));
  await tx.select({ id: customer.id }).from(customer).where(eq(customer.id, current!.customerId)).for("update");
  const [closed] = await tx
    .update(onlineCheckout)
    .set({ status: "succeeded" })
    .where(stillOpen(checkout.id, acting.now))
    .returning();
  if (!closed) throw new Conflict("checkout-expired");

  let held: Taken[] = [];
  if (closed.pointsHoldId) {
    const [spent] = await tx
      .update(pointsHold)
      .set({ status: "spent" })
      .where(and(eq(pointsHold.id, closed.pointsHoldId), eq(pointsHold.status, "held")))
      .returning({ id: pointsHold.id });
    if (!spent) throw new Conflict("checkout-expired");
    held = await tx
      .select({ lotId: pointsHoldLot.lotId, points: pointsHoldLot.points })
      .from(pointsHoldLot)
      .where(eq(pointsHoldLot.holdId, closed.pointsHoldId));
  }

  const bill = await loadBill(tx, current!, acting.now);
  const paying = { bill, ...acting };
  if (closed.voucherId) {
    const still = bill.vouchers.find((v) => v.id === closed.voucherId);
    if (!still || bill.voucherUsed) throw new Conflict("voucher-not-usable");
    await useVoucher(tx, paying, closed.voucherId, still.valueSen);
  }
  await spendOnJob(tx, paying, held, `spend:${closed.id}`);
  await insertBalancePayment(tx, paying, {
    channel: "online",
    method,
    amountSen: closed.amountSen,
    recordedByLoginId: null,
    sourceKey: closed.id,
  });
}

// the payment failed: the Points go back and the Voucher is left as it was
export async function failBalanceOnline(tx: Writer, checkout: Checkout, now: Date) {
  const [closed] = await tx
    .update(onlineCheckout)
    .set({ status: "failed" })
    .where(stillOpen(checkout.id, now))
    .returning();
  if (!closed) throw new Conflict("checkout-expired");
  if (closed.pointsHoldId) {
    await tx
      .update(pointsHold)
      .set({ status: "released" })
      .where(and(eq(pointsHold.id, closed.pointsHoldId), eq(pointsHold.status, "held")));
  }
}
