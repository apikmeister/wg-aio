import { and, eq, inArray } from "drizzle-orm";
import { customer, job, onlineCheckout, pointsHold, pointsHoldLot } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { SEN_PER_POINT, spendableStep } from "../points.js";
import { MINUTE } from "../time.js";
import { amountDue, freeLots, leftBeforePoints, loadBill } from "./bill.js";
import { Conflict } from "./change.js";
import type { Writer } from "./change.js";

const HOLD_MS = 15 * MINUTE;

export type Choice = { voucherId?: string | undefined; points: number };

// a reopened bill starts over: the open checkout ends and its Points go back
async function endOpenCheckout(tx: Writer, jobId: string) {
  const ended = await tx
    .update(onlineCheckout)
    .set({ status: "expired" })
    .where(and(eq(onlineCheckout.jobId, jobId), eq(onlineCheckout.status, "open")))
    .returning({ holdId: onlineCheckout.pointsHoldId });
  const holds = ended.flatMap((e) => (e.holdId ? [e.holdId] : []));
  if (holds.length) {
    await tx
      .update(pointsHold)
      .set({ status: "released" })
      .where(and(inArray(pointsHold.id, holds), eq(pointsHold.status, "held")));
  }
}

// holds the Points over the soonest-expiring Lots and opens the payment page for what's left
export async function startCheckout(
  tx: Writer,
  { id: jobId, customerId }: Pick<typeof job.$inferSelect, "id" | "customerId">,
  { voucherId, points }: Choice,
  { now, record }: { now: Date; record: ActorAudit },
) {
  if (!spendableStep(points)) throw new Conflict("points-steps");
  // every Points change queues up behind the Customer's row
  const [me] = await tx.select().from(customer).where(eq(customer.id, customerId)).for("update");
  const [current] = await tx.select().from(job).where(eq(job.id, jobId)).for("update");
  if (current!.step !== "ready") throw new Conflict("job-not-ready");
  await endOpenCheckout(tx, jobId);

  const bill = await loadBill(tx, current!, now);
  let voucherSen = 0;
  if (voucherId) {
    if (bill.voucherUsed) throw new Conflict("voucher-already-used");
    const chosen = bill.vouchers.find((v) => v.id === voucherId);
    if (!chosen) throw new Conflict("voucher-not-usable");
    voucherSen = chosen.valueSen;
  }
  if (points > 0) {
    if (me!.pointsBalance < 0) throw new Conflict("points-debt");
    if (points > bill.spendablePoints) throw new Conflict("not-enough-points");
    if (points * SEN_PER_POINT > leftBeforePoints(bill, voucherSen)) throw new Conflict("points-over-bill");
  }
  const amountSen = amountDue(bill, voucherSen, points);
  // nothing left to pay online: that goes straight to the Spend
  if (amountSen === 0) throw new Conflict("fully-covered");

  const expiresAt = new Date(now.getTime() + HOLD_MS);
  let holdId: string | null = null;
  const held: { lotId: string; points: number }[] = [];
  if (points > 0) {
    let wanted = points;
    for (const lot of await freeLots(tx, customerId, now)) {
      if (wanted === 0) break;
      const take = Math.min(lot.free, wanted);
      held.push({ lotId: lot.id, points: take });
      wanted -= take;
    }
    const [hold] = await tx.insert(pointsHold).values({ customerId, points, expiresAt, status: "held" }).returning();
    holdId = hold!.id;
    await tx.insert(pointsHoldLot).values(held.map((h) => ({ holdId: hold!.id, ...h })));
  }
  const [checkout] = await tx
    .insert(onlineCheckout)
    .values({
      purpose: "job_balance",
      jobId,
      amountSen,
      pointsHoldId: holdId,
      voucherId: voucherId ?? null,
      expiresAt,
      status: "open",
    })
    .returning();
  await record(
    {
      action: "checkout.start",
      targetType: "online_checkout",
      targetId: checkout!.id,
      after: { jobId, amountSen, points, voucherId: voucherId ?? null, voucherSen, pointsHoldId: holdId, lots: held },
    },
    tx,
  );
  return { checkout: checkout!, bill, voucherSen };
}
