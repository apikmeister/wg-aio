import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { jobBillRoute, jobCheckoutRoute, ONLINE_METHODS } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import { customer, job, onlineCheckout, pointsHold, pointsHoldLot } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import type { ProblemSlug } from "../http/problem.js";
import { SEN_PER_POINT } from "../points.js";
import { MINUTE } from "../time.js";
import { amountDue, billView, freeLots, leftBeforePoints, loadBill, spendableStep } from "./bill.js";
import type { Writer } from "./change.js";

const HOLD_MS = 15 * MINUTE;

class Refused extends Error {
  constructor(
    readonly status: 409 | 422,
    readonly slug: ProblemSlug,
  ) {
    super(slug);
  }
}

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

export function clubBillRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  // someone else's Job looks the same as one that isn't there
  async function ownJob(c: Context<AppEnv>, id: string, permission: Permission) {
    const [row] = await db.select().from(job).where(eq(job.id, id));
    return row && can(c.get("member"), permission, { customerId: row.customerId }).ok ? row : undefined;
  }

  app.openapi(jobBillRoute, async (c) => {
    const row = await ownJob(c, c.req.valid("param").id, "club.view");
    if (!row) return problem(c, 404, "not-found");
    if (row.step !== "ready") return problem(c, 409, "job-not-ready");
    return c.json(billView(await loadBill(db, row, await clock.now())), 200);
  });

  app.openapi(jobCheckoutRoute, async (c) => {
    const { voucherId, points } = c.req.valid("json");
    const row = await ownJob(c, c.req.valid("param").id, "checkout.online");
    if (!row) return problem(c, 404, "not-found");
    if (row.step !== "ready") return problem(c, 409, "job-not-ready");
    if (!spendableStep(points)) return problem(c, 422, "points-steps");
    const now = await clock.now();
    const record = actorAudit(c, audit, row);

    try {
      const started = await db.transaction(async (tx) => {
        // every Points change queues up behind the Customer's row
        const [me] = await tx.select().from(customer).where(eq(customer.id, row.customerId)).for("update");
        const [current] = await tx.select().from(job).where(eq(job.id, row.id)).for("update");
        if (current!.step !== "ready") throw new Refused(409, "job-not-ready");
        await endOpenCheckout(tx, row.id);

        const bill = await loadBill(tx, current!, now);
        let voucherSen = 0;
        if (voucherId) {
          if (bill.voucherUsed) throw new Refused(422, "voucher-already-used");
          const chosen = bill.vouchers.find((v) => v.id === voucherId);
          if (!chosen) throw new Refused(422, "voucher-not-usable");
          voucherSen = chosen.valueSen;
        }
        if (points > 0) {
          if (me!.pointsBalance < 0) throw new Refused(422, "points-debt");
          if (points > bill.spendablePoints) throw new Refused(422, "not-enough-points");
          if (points * SEN_PER_POINT > leftBeforePoints(bill, voucherSen)) throw new Refused(422, "points-over-bill");
        }
        const amountSen = amountDue(bill, voucherSen, points);
        // nothing left to pay online: that goes straight to the Spend
        if (amountSen === 0) throw new Refused(409, "fully-covered");

        const expiresAt = new Date(now.getTime() + HOLD_MS);
        let holdId: string | null = null;
        const held: { lotId: string; points: number }[] = [];
        if (points > 0) {
          let wanted = points;
          for (const lot of await freeLots(tx, row.customerId, now)) {
            if (wanted === 0) break;
            const take = Math.min(lot.free, wanted);
            held.push({ lotId: lot.id, points: take });
            wanted -= take;
          }
          const [hold] = await tx
            .insert(pointsHold)
            .values({ customerId: row.customerId, points, expiresAt, status: "held" })
            .returning();
          holdId = hold!.id;
          await tx.insert(pointsHoldLot).values(held.map((h) => ({ holdId: hold!.id, ...h })));
        }
        const [checkout] = await tx
          .insert(onlineCheckout)
          .values({
            purpose: "job_balance",
            jobId: row.id,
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
            after: {
              jobId: row.id,
              amountSen,
              points,
              voucherId: voucherId ?? null,
              voucherSen,
              pointsHoldId: holdId,
              lots: held,
            },
          },
          tx,
        );
        return { checkout: checkout!, voucherSen };
      });

      const { checkout, voucherSen } = started;
      return c.json(
        {
          id: checkout.id,
          jobId: row.id,
          amountSen: checkout.amountSen,
          status: checkout.status,
          expiresAt: checkout.expiresAt.toISOString(),
          secondsLeft: Math.ceil(HOLD_MS / 1000),
          methods: [...ONLINE_METHODS],
          points,
          pointsValueSen: points * SEN_PER_POINT,
          voucher: voucherId ? { id: voucherId, valueSen: voucherSen } : null,
        },
        201,
      );
    } catch (e) {
      if (e instanceof Refused) return problem(c, e.status, e.slug);
      throw e;
    }
  });
}
