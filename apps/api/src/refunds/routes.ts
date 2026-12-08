import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { refundApproveRoute, refundListRoute, refundRaiseRoute, refundRejectRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { createAuthKit } from "../auth/kit.js";
import { refusePassword } from "../auth/password-check.js";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Config } from "../config.js";
import { lockCustomer } from "../customers.js";
import { carSale, customer, job, pointsLot, refundRequest } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { badCursor, decodeCursor, encodeCursor, UUID } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { approveRefund } from "./approve.js";
import { freeze, thaw } from "./freeze.js";
import { earnedLot, paymentsOf } from "./subject.js";
import type { Subject } from "./subject.js";
import { oneRefund, raisedMicros, refundView, selectRefunds, visibleTo } from "./view.js";

const PAGE = 50;

// a Branch Manager raises on a Job, Sales on a car sale, and the Owner decides with their password
export function refundRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit, cache } = deps;
  const kit = createAuthKit(config, deps);

  // whose money and Points it is, and whether it can be refunded now
  async function subjectOf(on: { jobId?: string | null; carSaleId?: string | null }, reader: Writer = db) {
    if (on.jobId) {
      const [row] = await reader.select().from(job).where(eq(job.id, on.jobId));
      if (!row) return undefined;
      return {
        subject: { jobId: row.id, carSaleId: null } as Subject,
        refundOf: "job" as const,
        customerId: row.customerId,
        branchId: row.branchId,
        refundable: row.step === "collected",
      };
    }
    const [row] = await reader.select().from(carSale).where(eq(carSale.id, on.carSaleId!));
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

    const record = actorAudit(c, audit, { branchId, customerId });
    let id = "";
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        await lockCustomer(tx, customerId);
        // read again behind the lock, as an approval may have just changed the sale
        if (!(await subjectOf(body, tx))!.refundable) throw new Conflict("not-refundable");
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
        const frozen = await freeze(tx, await earnedLot(tx, subject));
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

  // the request, and the Customer and Branch it concerns; the Owner can't decide one for their own Customer
  async function decidable(c: Context<AppEnv>, id: string) {
    const { actor } = c.get("auth");
    if (!actor || !holdsPermission(actor, "refund.approve")) return { refused: problem(c, 403, "forbidden") };
    const [request] = await db.select().from(refundRequest).where(eq(refundRequest.id, id));
    if (!request) return { refused: problem(c, 404, "not-found") };
    const { customerId, branchId } = (await subjectOf(request))!;
    if (!can(actor, "refund.approve", { customerId }).ok) return { refused: problem(c, 403, "forbidden") };
    return { actor, customerId, branchId };
  }

  // the Customer first, as every Points change does, then the request, which must still be open
  async function stillOpen(tx: Writer, customerId: string, id: string) {
    await lockCustomer(tx, customerId);
    const [current] = await tx.select().from(refundRequest).where(eq(refundRequest.id, id)).for("update");
    if (current!.status !== "open") throw new Conflict("request-closed");
    return current!;
  }

  app.openapi(refundApproveRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await decidable(c, id);
    if ("refused" in found) return found.refused;
    const { actor, customerId, branchId } = found;
    const wrong = await refusePassword(kit, c, c.req.valid("json").password);
    if (wrong) return wrong;

    const now = await clock.now();
    const record = actorAudit(c, audit, { branchId, customerId });
    let carTakenBack = false;
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        const request = await stillOpen(tx, customerId, id);
        ({ carTakenBack } = await approveRefund(tx, {
          request,
          customerId,
          branchId,
          actorId: actor.id,
          now,
          record,
          audit,
          clientIp: c.get("clientIp"),
        }));
      },
      "request-closed",
    );
    if (refused) return problem(c, 409, refused);
    if (carTakenBack) await cache.refresh(["listings"]);
    return c.json(await oneRefund(db, actor, id), 200);
  });

  app.openapi(refundRejectRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const found = await decidable(c, id);
    if ("refused" in found) return found.refused;
    const { actor, customerId, branchId } = found;
    const wrong = await refusePassword(kit, c, body.password);
    if (wrong) return wrong;

    const now = await clock.now();
    const record = actorAudit(c, audit, { branchId, customerId });
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        const request = await stillOpen(tx, customerId, id);
        const lot = await earnedLot(tx, request);
        const thawed = lot && (await thaw(tx, lot, now));
        await tx
          .update(refundRequest)
          .set({ status: "rejected", decidedByLoginId: actor.id, decidedAt: now })
          .where(eq(refundRequest.id, id));
        await record(
          {
            action: "refund.reject",
            targetType: "refund_request",
            targetId: id,
            before: { status: "open", lotStatus: lot?.status ?? null },
            after: {
              status: "rejected",
              amountSen: request.amountSen,
              raisedBy: request.raisedByLoginId,
              lotStatus: thawed?.status ?? null,
            },
            reason: body.reason,
          },
          tx,
        );
      },
      "request-closed",
    );
    if (refused) return problem(c, 409, refused);
    return c.json(await oneRefund(db, actor, id), 200);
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
