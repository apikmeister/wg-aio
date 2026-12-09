import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, gt } from "drizzle-orm";
import { voucherCancelRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { verifyManagerPin } from "../auth/pin.js";
import { lockCustomer } from "../customers.js";
import { voucher } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { commitOrRefuse, Conflict } from "../jobs/change.js";
import { numberSettings } from "../settings.js";
import { DAY } from "../time.js";
import { creditLot } from "./ledger.js";
import { usable } from "./vouchers.js";

// cancelled at the actor's own counter; the Owner has none
export function voucherCancelRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(voucherCancelRoute, async (c) => {
    const { approverLoginId, pin, reason } = c.req.valid("json");
    const [v] = await db
      .select()
      .from(voucher)
      .where(eq(voucher.id, c.req.valid("param").id));
    if (!v) return problem(c, 404, "not-found");
    const actor = c.get("auth").actor;
    const branchId = actor?.branchId ?? null;
    const target = { customerId: v.customerId, ...(branchId ? { branchId } : {}) };
    if (!actor || !can(actor, "voucher.cancel", target).ok) return problem(c, 403, "forbidden");
    const now = await clock.now();
    if (!usable(v, now)) return problem(c, 409, "voucher-not-cancellable");

    const clientIp = c.get("clientIp");
    const pinCheck = await verifyManagerPin(deps, {
      managerLoginId: approverLoginId,
      pin,
      branchId,
      customerId: v.customerId,
      clientIp,
    });
    if (!pinCheck.ok) {
      if (pinCheck.reason === "wrong") return problem(c, 403, "wrong-pin", { attemptsLeft: pinCheck.triesLeft });
      if (pinCheck.reason === "locked") {
        return problem(c, 403, "pin-locked", { retryAfterSeconds: pinCheck.retryAfterSeconds });
      }
      return problem(c, 403, "approver-not-allowed");
    }

    const record = actorAudit(c, audit, { branchId, customerId: v.customerId });
    const result = await commitOrRefuse(
      db,
      async (tx) => {
        const me = await lockCustomer(tx, v.customerId);
        const [done] = await tx
          .update(voucher)
          .set({ status: "cancelled" })
          .where(and(eq(voucher.id, v.id), eq(voucher.status, "active"), gt(voucher.expiresAt, now)))
          .returning({ id: voucher.id });
        if (!done) throw new Conflict("voucher-not-cancellable");

        let returnedLot = null;
        if (v.pointsSpent > 0) {
          const { "voucher_return.days": days } = await numberSettings(tx, ["voucher_return.days"]);
          const credited = await creditLot(tx, {
            me,
            lot: {
              companyId: v.companyId,
              category: "voucher_cancelled",
              amount: v.pointsSpent,
              earnedAt: now,
              availableAt: now,
              expiresAt: new Date(now.getTime() + days * DAY),
              qualifying: false,
              voucherId: v.id,
            },
            spendable: true,
            movement: {
              type: "return",
              category: "voucher_cancelled",
              branchId,
              actorLoginId: actor.id,
              approverLoginId,
              reason,
              linkedType: "voucher",
              linkedId: v.id,
              at: now,
            },
            key: `voucher_cancel:${v.id}`,
            audit,
            clientIp,
          });
          returnedLot = {
            id: credited.lot.id,
            points: credited.left,
            debtRepaid: v.pointsSpent - credited.left,
            expiresAt: credited.lot.expiresAt.toISOString(),
            qualifying: false,
          };
          await record(
            {
              action: "points.return",
              approverLoginId,
              targetType: "points_movement",
              targetId: credited.movementId,
              before: { balance: me.pointsBalance },
              after: {
                balance: credited.balance,
                points: returnedLot.points,
                debtRepaid: returnedLot.debtRepaid,
                lotId: credited.lot.id,
                expiresAt: returnedLot.expiresAt,
                qualifying: false,
                voucherId: v.id,
              },
              reason,
            },
            tx,
          );
        }
        await record(
          {
            action: "voucher.cancel",
            approverLoginId,
            targetType: "voucher",
            targetId: v.id,
            before: { status: "active" },
            after: {
              status: "cancelled",
              returnedPoints: returnedLot?.points ?? 0,
              debtRepaid: returnedLot?.debtRepaid ?? 0,
              lotId: returnedLot?.id ?? null,
            },
            reason,
          },
          tx,
        );
        return returnedLot;
      },
      "voucher-not-cancellable",
    );
    if ("refused" in result) return problem(c, 409, result.refused);
    return c.json({ voucher: { id: v.id, status: "cancelled" as const }, returnedLot: result.done }, 200);
  });
}
