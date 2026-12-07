import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, gt } from "drizzle-orm";
import { checkoutRoute, checkoutSimulateRoute, ONLINE_METHODS } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { bayClaim, booking, branch, job, onlineCheckout, payment, quotation } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { commitOrConflict } from "../jobs/change.js";
import { expireCheckout, failBalanceOnline, payBalanceOnline } from "../jobs/checkout.js";
import type { Outbox } from "../messages/outbox.js";
import { acceptQuotation } from "../quotations/accepted.js";
import { actorAudit, type ActorAudit } from "../http/actor-audit.js";
import { sendBookingConfirmed } from "./confirmed.js";

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
type OnlineMethod = (typeof ONLINE_METHODS)[number];
type CheckoutWithBooking = {
  checkout: typeof onlineCheckout.$inferSelect;
  booking: typeof booking.$inferSelect;
  quotationRequestId: string | null;
};
type Settling = { found: CheckoutWithBooking; now: Date; record: ActorAudit };
type Found = Omit<CheckoutWithBooking, "booking"> & {
  booking: CheckoutWithBooking["booking"] | null;
  job: typeof job.$inferSelect | null;
};
type Settle = { method: OnlineMethod; outcome: "success" | "failure" };

// thrown when another call settled the checkout first
class AlreadySettled extends Error {}

const stillHeld = (id: string, now: Date) =>
  and(eq(booking.id, id), eq(booking.status, "tentative"), gt(booking.holdExpiresAt, now));
const stillOpen = (id: string) => and(eq(onlineCheckout.id, id), eq(onlineCheckout.status, "open"));

type DepositPaid = { method: OnlineMethod; amountSen: number; paidAt: Date; sourceKey: string };

// a Deposit paid online, kept by the Company the Branch belongs to
export async function insertOnlineDeposit(
  tx: Tx,
  { id, branchId }: { id: string; branchId: string },
  paid: DepositPaid,
) {
  const [owner] = await tx.select({ companyId: branch.companyId }).from(branch).where(eq(branch.id, branchId));
  const [deposit] = await tx
    .insert(payment)
    .values({
      bookingId: id,
      companyId: owner!.companyId,
      branchId,
      kind: "deposit",
      channel: "online",
      status: "succeeded",
      ...paid,
    })
    .returning();
  return deposit!;
}

// the countdown runs on the Demo Clock, which the browser doesn't know
export function checkoutTiming(checkout: Pick<typeof onlineCheckout.$inferSelect, "status" | "expiresAt">, now: Date) {
  const msLeft = checkout.expiresAt.getTime() - now.getTime();
  const open = checkout.status === "open";
  return {
    status: open && msLeft <= 0 ? ("expired" as const) : checkout.status,
    expiresAt: checkout.expiresAt.toISOString(),
    secondsLeft: open ? Math.max(0, Math.ceil(msLeft / 1000)) : 0,
  };
}

// rows are taken Booking first, then its claim, then the checkout, the same order as the hold release
async function confirmDeposit(tx: Tx, outbox: Outbox, { found, now, record }: Settling, method: OnlineMethod) {
  const [confirmed] = await tx
    .update(booking)
    .set({ status: "confirmed" })
    .where(stillHeld(found.booking.id, now))
    .returning();
  if (!confirmed) throw new AlreadySettled();
  const [closed] = await tx
    .update(onlineCheckout)
    .set({ status: "succeeded" })
    .where(stillOpen(found.checkout.id))
    .returning();
  if (!closed) throw new AlreadySettled();
  const deposit = await insertOnlineDeposit(tx, confirmed, {
    method,
    amountSen: closed.amountSen,
    paidAt: now,
    sourceKey: closed.id,
  });
  await record(
    {
      action: "payment.create",
      targetType: "payment",
      targetId: deposit.id,
      after: { kind: "deposit", method, amountSen: deposit.amountSen, bookingId: confirmed.id },
    },
    tx,
  );
  await record(
    {
      action: "booking.confirm",
      targetType: "booking",
      targetId: confirmed.id,
      before: { status: "tentative" },
      after: { status: "confirmed" },
    },
    tx,
  );
  if (confirmed.quotationId) await acceptQuotation(tx, confirmed.quotationId, record);
  await sendBookingConfirmed(tx, outbox, confirmed.id);
}

// the Bay time goes back, and the Customer can pick a time again
async function releaseUnpaid(tx: Tx, { found, now, record }: Settling) {
  const [released] = await tx
    .update(booking)
    .set({ status: "released" })
    .where(stillHeld(found.booking.id, now))
    .returning();
  if (!released) throw new AlreadySettled();
  await tx.delete(bayClaim).where(eq(bayClaim.bookingId, released.id));
  const [closed] = await tx
    .update(onlineCheckout)
    .set({ status: "failed" })
    .where(stillOpen(found.checkout.id))
    .returning();
  if (!closed) throw new AlreadySettled();
  await record(
    {
      action: "booking.release",
      targetType: "booking",
      targetId: released.id,
      before: { status: "tentative" },
      after: { status: "released" },
      reason: "deposit_failed",
    },
    tx,
  );
}

// a settled checkout always gives the same answer
const outcomeOf = ({ checkout }: Pick<Found, "checkout">) =>
  checkout.status === "succeeded" || checkout.status === "failed" ? checkout.status : undefined;

// the mock payment page, for a Booking's Deposit or a Job's balance
export function checkoutRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // someone else's checkout looks the same as one that isn't there
  async function find(c: Context<AppEnv>, id: string, acting: "read" | "pay"): Promise<Found | undefined> {
    const [row] = await db
      .select({ checkout: onlineCheckout, booking, job, quotationRequestId: quotation.requestId })
      .from(onlineCheckout)
      .leftJoin(booking, eq(booking.id, onlineCheckout.bookingId))
      .leftJoin(job, eq(job.id, onlineCheckout.jobId))
      .leftJoin(quotation, eq(quotation.id, booking.quotationId))
      .where(eq(onlineCheckout.id, id));
    const customerId = row?.booking?.customerId ?? row?.job?.customerId;
    if (!row || !customerId) return undefined;
    const permission: Permission = acting === "read" ? "club.view" : row.job ? "checkout.online" : "booking.create";
    return can(c.get("member"), permission, { customerId }).ok ? row : undefined;
  }

  const view = ({ checkout, booking: b, job: j, quotationRequestId }: Found, now: Date) => ({
    id: checkout.id,
    purpose: checkout.purpose,
    amountSen: checkout.amountSen,
    ...checkoutTiming(checkout, now),
    methods: [...ONLINE_METHODS],
    booking: b ? { id: b.id, code: b.code, status: b.status } : null,
    job: j ? { id: j.id, code: j.code, step: j.step } : null,
    quotationRequestId,
  });

  app.openapi(checkoutRoute, async (c) => {
    const found = await find(c, c.req.valid("param").id, "read");
    if (!found) return problem(c, 404, "not-found");
    return c.json(view(found, await clock.now()), 200);
  });

  // a Job's balance; a lost race or a hold that ran out shows up as the checkout's own outcome
  async function settleBalance(c: Context<AppEnv>, found: Found, settle: Settle, now: Date) {
    const paidJob = found.job!;
    const acting = { actorId: c.get("member").id, record: actorAudit(c, audit, paidJob), now };
    const { checkout } = found;
    const slug = await commitOrConflict(
      db,
      (tx) =>
        settle.outcome === "success"
          ? payBalanceOnline(tx, checkout, settle.method, acting)
          : failBalanceOnline(tx, checkout, now),
      "checkout-expired",
    );
    return slug === "checkout-expired" ? undefined : slug;
  }

  app.openapi(checkoutSimulateRoute, async (c) => {
    const { id } = c.req.valid("param");
    const settle = c.req.valid("json");
    const found = await find(c, id, "pay");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    const answer = (row: Found, settled: "succeeded" | "failed") =>
      c.json({ outcome: settled, checkout: view(row, now) }, 200);

    // a repeat gets the first result
    const first = outcomeOf(found);
    if (first) return answer(found, first);
    if (found.checkout.status !== "open" || found.checkout.expiresAt <= now) {
      // a balance checkout gives its Points back as soon as anyone notices it ran out
      if (found.job) await db.transaction((tx) => expireCheckout(tx, id));
      return problem(c, 409, "checkout-expired");
    }

    if (found.job) {
      const refused = await settleBalance(c, found, settle, now);
      if (refused) return problem(c, 409, refused);
    } else {
      const deposit = { ...found, booking: found.booking! };
      const settling = { found: deposit, now, record: actorAudit(c, audit, deposit.booking) };
      await db
        .transaction((tx) =>
          settle.outcome === "success"
            ? confirmDeposit(tx, outbox, settling, settle.method)
            : releaseUnpaid(tx, settling),
        )
        .catch((e: unknown) => {
          if (!(e instanceof AlreadySettled)) throw e;
        });
    }

    // a repeat racing this one may have got there first
    const latest = await find(c, id, "pay");
    const settled = latest && outcomeOf(latest);
    return latest && settled ? answer(latest, settled) : problem(c, 409, "checkout-expired");
  });
}
