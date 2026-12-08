import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, sql } from "drizzle-orm";
import { refundListRoute, refundRaiseRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { lockCustomer } from "../customers.js";
import { carSale, customer, job, pointsLot, refundRequest } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { badCursor, decodeCursor, encodeCursor, UUID } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { earnedLot, paymentsOf } from "./subject.js";
import type { Subject } from "./subject.js";
import { oneRefund, raisedMicros, refundView, selectRefunds, visibleTo } from "./view.js";

const PAGE = 50;

// a Branch Manager raises on a Job, Sales on a car sale, and the Owner decides with their password
export function refundRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, audit } = deps;

  async function subjectOf(body: { jobId: string } | { carSaleId: string }) {
    if ("jobId" in body) {
      const [row] = await db.select().from(job).where(eq(job.id, body.jobId));
      if (!row) return undefined;
      return {
        subject: { jobId: row.id, carSaleId: null } as Subject,
        refundOf: "job" as const,
        customerId: row.customerId,
        branchId: row.branchId,
        refundable: row.step === "collected",
      };
    }
    const [row] = await db.select().from(carSale).where(eq(carSale.id, body.carSaleId));
    if (!row) return undefined;
    return {
      subject: { jobId: null, carSaleId: row.id } as Subject,
      refundOf: "carSale" as const,
      customerId: row.buyerCustomerId,
      branchId: null,
      refundable: row.status === "completed",
    };
  }

  app.openapi(refundRaiseRoute, async (c) => {
    const { actor } = c.get("auth");
    const body = c.req.valid("json");
    if (!actor || !holdsPermission(actor, "refund.raise")) return problem(c, 403, "forbidden");
    const found = await subjectOf(body);
    if (!found) return problem(c, 404, "not-found");
    const { subject, customerId, branchId } = found;
    const target = { refundOf: found.refundOf, customerId, ...(branchId ? { branchId } : {}) };
    if (!can(actor, "refund.raise", target).ok) return problem(c, 403, "forbidden");
    if (!found.refundable) return problem(c, 409, "not-refundable");

    const record = actorAudit(c, audit, { branchId, customerId });
    let id = "";
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        await lockCustomer(tx, customerId);
        const [open] = await tx
          .select({ id: refundRequest.id })
          .from(refundRequest)
          .where(
            and(
              subject.jobId ? eq(refundRequest.jobId, subject.jobId) : eq(refundRequest.carSaleId, subject.carSaleId!),
              eq(refundRequest.status, "open"),
            ),
          );
        if (open) throw new Conflict("refund-open");
        const money = await paymentsOf(tx, subject);
        const left = money.paidSen - money.refundedSen;
        if (body.amountSen > left) throw new Conflict("refund-over-paid");

        const [row] = await tx
          .insert(refundRequest)
          .values({
            ...subject,
            amountSen: body.amountSen,
            isFull: body.amountSen === left,
            reason: body.reason,
            raisedByLoginId: actor.id,
            status: "open",
          })
          .returning();
        id = row!.id;
        const frozen = await freeze(tx, subject);
        await record(
          {
            action: "refund.raise",
            targetType: "refund_request",
            targetId: id,
            after: {
              ...subject,
              amountSen: body.amountSen,
              isFull: row!.isFull,
              lotId: frozen?.id ?? null,
              frozenPoints: frozen?.remaining ?? 0,
            },
            reason: body.reason,
          },
          tx,
        );
      },
      "conflict",
    );
    if (refused) return problem(c, refused === "refund-over-paid" ? 422 : 409, refused);
    return c.json(await oneRefund(db, actor, id), 201);
  });

  app.openapi(refundListRoute, async (c) => {
    const { actor } = c.get("auth");
    if (!actor || !(holdsPermission(actor, "refund.raise") || holdsPermission(actor, "refund.approve"))) {
      return problem(c, 403, "forbidden");
    }
    const { status, cursor, limit = PAGE } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);
    const rows = await selectRefunds(db, [
      visibleTo(actor),
      status ? eq(refundRequest.status, status) : undefined,
      after
        ? sql`(${raisedMicros}::bigint, ${refundRequest.id}) < (${after.micros}::bigint, ${after.id}::uuid)`
        : undefined,
    ])
      .orderBy(desc(refundRequest.createdAt), desc(refundRequest.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json(
      {
        refunds: await Promise.all(page.map((row) => refundView(db, actor, row))),
        nextCursor: rows.length > limit && last ? encodeCursor(last.raisedMicros, last.r.id) : null,
      },
      200,
    );
  });
}

// the sale's own Lot can't be spent while the request is open, so it leaves the balance or the Pending
async function freeze(tx: Writer, subject: Subject) {
  const lot = await earnedLot(tx, subject);
  if (!lot || (lot.status !== "available" && lot.status !== "pending")) return undefined;
  await tx.update(pointsLot).set({ status: "frozen" }).where(eq(pointsLot.id, lot.id));
  const cached = lot.status === "available" ? customer.pointsBalance : customer.pointsPending;
  await tx
    .update(customer)
    .set({ [lot.status === "available" ? "pointsBalance" : "pointsPending"]: sql`${cached} - ${lot.remaining}` })
    .where(eq(customer.id, lot.customerId));
  return lot;
}
