import { randomUUID } from "node:crypto";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, ne, or } from "drizzle-orm";
import { adminJobBillRoute, counterCheckoutRoute, paymentVoidRoute, voucherScanRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { verifyManagerPin } from "../auth/pin.js";
import { sha256 } from "../auth/tokens.js";
import { job, payment, voucher } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { jobLookup, jobTarget, refuseAtStep } from "./access.js";
import { billView, loadBill } from "./bill.js";
import { commitOrConflict, Conflict } from "./change.js";
import { lockForPaying, priceChoice, refusePaying, spendChoice, spentView } from "./checkout.js";
import { insertBalancePayment, paymentView } from "./pay.js";

type JobRow = typeof job.$inferSelect;
type PaymentRow = typeof payment.$inferSelect;

// the Deposit of the Job's Booking, the Job's own payments and the refunds of either
export const paymentsOf = (row: Pick<JobRow, "id" | "bookingId">) =>
  row.bookingId ? or(eq(payment.jobId, row.id), eq(payment.bookingId, row.bookingId)) : eq(payment.jobId, row.id);

// Front Desk takes payment, and a manager's PIN voids it
export function counterRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, audit } = deps;
  const jobFor = jobLookup(deps);

  app.openapi(adminJobBillRoute, async (c) => {
    const lookup = await jobFor(c, c.req.valid("param").id, "checkout.counter");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    if (row.step !== "ready" && row.step !== "collected") return problem(c, 409, "job-not-ready");
    const payments = await db
      .select()
      .from(payment)
      .where(paymentsOf(row))
      .orderBy(asc(payment.paidAt), asc(payment.id));
    return c.json({ bill: billView(await loadBill(db, row, acting.now)), payments: payments.map(paymentView) }, 200);
  });

  app.openapi(voucherScanRoute, async (c) => {
    const lookup = await jobFor(c, c.req.valid("param").id, "checkout.counter");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["ready"] });
    if (notNow) return notNow;
    const [scanned] = await db
      .select({ id: voucher.id })
      .from(voucher)
      .where(eq(voucher.tokenHash, sha256(c.req.valid("json").voucherToken)));
    const bill = billView(await loadBill(db, row, acting.now));
    if (bill.voucherUsed) return problem(c, 422, "voucher-already-used");
    const usable = bill.vouchers.find((v) => v.id === scanned?.id);
    if (!usable) return problem(c, 422, "voucher-not-usable");
    return c.json(usable, 200);
  });

  app.openapi(counterCheckoutRoute, async (c) => {
    const { voucherToken, points, payments } = c.req.valid("json");
    const lookup = await jobFor(c, c.req.valid("param").id, "checkout.counter");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["ready"] });
    if (notNow) return notNow;

    // the QR names the Voucher; whose it is and whether it fits this bill is checked with the rest
    let voucherId: string | undefined;
    if (voucherToken) {
      const [scanned] = await db
        .select({ id: voucher.id })
        .from(voucher)
        .where(eq(voucher.tokenHash, sha256(voucherToken)));
      if (!scanned) return problem(c, 422, "voucher-not-usable");
      voucherId = scanned.id;
    }

    let paid: { voucherSen: number; rows: PaymentRow[] } | undefined;
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        const { balance, bill } = await lockForPaying(tx, row, acting.now);
        const choice = { voucherId, points };
        const { voucherSen, amountSen } = priceChoice(bill, balance, choice);
        if (payments.reduce((sum, p) => sum + p.amountSen, 0) !== amountSen) throw new Conflict("payments-mismatch");
        const paying = await spendChoice(tx, bill, choice, voucherSen, acting);
        const key = randomUUID();
        const rows: PaymentRow[] = [];
        for (const [i, p] of payments.entries()) {
          rows.push(
            await insertBalancePayment(tx, paying, {
              channel: "counter",
              method: p.method,
              amountSen: p.amountSen,
              recordedByLoginId: acting.actorId,
              sourceKey: `counter:${key}:${i + 1}`,
            }),
          );
        }
        paid = { voucherSen, rows };
      },
      "job-changed",
    );
    if (refused) return refusePaying(c, refused);

    const { voucherSen, rows } = paid!;
    return c.json({ ...spentView(row.id, { voucherId, points }, voucherSen), payments: rows.map(paymentView) }, 201);
  });

  app.openapi(paymentVoidRoute, async (c) => {
    const { approverLoginId, pin, reason } = c.req.valid("json");
    const [paid] = await db
      .select()
      .from(payment)
      .where(eq(payment.id, c.req.valid("param").id));
    const [owner] = paid?.jobId
      ? await db.select().from(job).where(eq(job.id, paid.jobId))
      : paid?.bookingId
        ? await db.select().from(job).where(eq(job.bookingId, paid.bookingId))
        : [];
    if (!paid || !owner) return problem(c, 404, "not-found");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "payment.void", jobTarget(owner)).ok) return problem(c, 403, "forbidden");
    if (owner.step === "collected") return problem(c, 403, "job-collected");
    if (owner.step === "cancelled") return problem(c, 409, "job-closed");
    if (paid.kind !== "balance" || paid.status !== "succeeded") return problem(c, 409, "payment-not-voidable");

    const pinCheck = await verifyManagerPin(deps, {
      managerLoginId: approverLoginId,
      pin,
      branchId: owner.branchId,
      customerId: owner.customerId,
      clientIp: c.get("clientIp"),
    });
    if (!pinCheck.ok) {
      if (pinCheck.reason === "wrong") return problem(c, 403, "wrong-pin", { attemptsLeft: pinCheck.triesLeft });
      if (pinCheck.reason === "locked") {
        return problem(c, 403, "pin-locked", { retryAfterSeconds: pinCheck.retryAfterSeconds });
      }
      return problem(c, 403, "approver-not-allowed");
    }

    const record = actorAudit(c, audit, owner);
    const voidBy = actor.id;
    let voided: PaymentRow | undefined;
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        // collecting takes the same lock, so a void can't slip in after it
        const [open] = await tx
          .select({ id: job.id })
          .from(job)
          .where(and(eq(job.id, owner.id), ne(job.step, "collected")))
          .for("update");
        if (!open) throw new Conflict("job-collected");
        [voided] = await tx
          .update(payment)
          .set({ status: "voided", voidByLoginId: voidBy, voidApproverLoginId: approverLoginId, voidReason: reason })
          .where(and(eq(payment.id, paid.id), eq(payment.status, "succeeded")))
          .returning();
        if (!voided) throw new Conflict("payment-not-voidable");
        await record(
          {
            action: "payment.void",
            approverLoginId,
            targetType: "payment",
            targetId: paid.id,
            before: { status: "succeeded", method: paid.method, amountSen: paid.amountSen },
            after: { status: "voided" },
            reason,
          },
          tx,
        );
      },
      "job-changed",
    );
    if (refused) return problem(c, refused === "job-collected" ? 403 : 409, refused);
    return c.json(paymentView(voided!), 200);
  });
}
