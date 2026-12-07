import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { asc, eq } from "drizzle-orm";
import {
  adminBookingAvailabilityRoute,
  adminBookingCustomerRoute,
  adminBookingOptionsRoute,
  staffBookingCreateRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Config } from "../config.js";
import { branch, customer, payment, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { MINUTE } from "../time.js";
import { sendDepositLink } from "./confirmed.js";
import { bookingRequests, HOLD_MINUTES, lineFields, offeredStart, startsFrom } from "./request.js";
import { claimSlot, holdOrConfirm, nextStarts } from "./service.js";
import type { Claim } from "./service.js";

type Ctx = Context<AppEnv>;

// Bookings staff make for a Customer at the counter; the Booking Terms wait for check-in, with the Customer there
export function staffBookingRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, audit, outbox } = deps;
  const requests = bookingRequests(deps);

  // the actor's own Branch, for a Customer who isn't their own
  async function staffContext(c: Ctx, branchId: string, vehicleId: string) {
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "booking.staffCreate", { branchId }).ok) return { refused: problem(c, 403, "forbidden") };
    const [booked] = await db.select().from(vehicle).where(eq(vehicle.id, vehicleId));
    const ownerCustomerId = booked?.ownerCustomerId;
    if (!booked || !ownerCustomerId) return { refused: problem(c, 404, "not-found") };
    if (!can(actor, "booking.staffCreate", { branchId, customerId: ownerCustomerId }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const context = await requests.menuContext(c, branchId, { ...booked, ownerCustomerId });
    if ("refused" in context) return { refused: context.refused };
    return { ...context, actor };
  }

  // who Front Desk is booking for, and what they can book it on
  app.openapi(adminBookingCustomerRoute, async (c) => {
    const { branchId, phone } = c.req.valid("query");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "booking.staffCreate", { branchId }).ok) return problem(c, 403, "forbidden");
    const [[place], [found]] = await Promise.all([
      db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId)),
      db
        .select({ id: customer.id, name: customer.name, phone: customer.phone })
        .from(customer)
        .where(eq(customer.phone, phone)),
    ]);
    if (!place || !found) return problem(c, 404, "not-found");
    if (!can(actor, "booking.staffCreate", { branchId, customerId: found.id }).ok) return problem(c, 403, "forbidden");
    const vehicles = await db
      .select({
        id: vehicle.id,
        plate: vehicle.plate,
        make: vehicle.make,
        model: vehicle.model,
        sizeClass: vehicle.sizeClass,
      })
      .from(vehicle)
      .where(eq(vehicle.ownerCustomerId, found.id))
      .orderBy(asc(vehicle.createdAt), asc(vehicle.id));
    return c.json({ customer: found, vehicles }, 200);
  });

  app.openapi(adminBookingOptionsRoute, async (c) => {
    const { branchId, vehicleId } = c.req.valid("query");
    const context = await staffContext(c, branchId, vehicleId);
    if ("refused" in context) return context.refused;
    return c.json(await requests.options(context), 200);
  });

  app.openapi(adminBookingAvailabilityRoute, async (c) => {
    const { branchId, vehicleId, serviceIds, date } = c.req.valid("query");
    const context = await staffContext(c, branchId, vehicleId);
    if ("refused" in context) return context.refused;
    const resolved = await requests.resolve(c, context, serviceIds);
    if ("refused" in resolved) return resolved.refused;
    return c.json(await requests.availability(resolved, date), 200);
  });

  app.openapi(staffBookingCreateRoute, async (c) => {
    const { branchId, vehicleId, serviceIds, start, deposit = { via: "link" } } = c.req.valid("json");
    const context = await staffContext(c, branchId, vehicleId);
    if ("refused" in context) return context.refused;
    const resolved = await requests.resolve(c, context, serviceIds);
    if ("refused" in resolved) return resolved.refused;
    const slot = offeredStart(resolved, new Date(start));
    if (!slot) return problem(c, 422, "start-not-offered");

    const customerId = resolved.vehicle.ownerCustomerId;
    const { depositSen } = resolved.price;
    const atCounter = depositSen > 0 && deposit.via === "counter" ? deposit.method : undefined;
    const holdExpiresAt =
      depositSen > 0 && !atCounter ? new Date(resolved.now.getTime() + HOLD_MINUTES * MINUTE) : null;
    const record = actorAudit(c, audit, { branchId, customerId });
    const lines = lineFields(resolved);
    const claim: Claim = {
      schedule: resolved.schedule,
      slot,
      bayType: resolved.bayType,
      booking: {
        branchId,
        customerId,
        vehicleId,
        kind: "service",
        status: holdExpiresAt ? "tentative" : "confirmed",
        holdExpiresAt,
        sizeClass: resolved.vehicle.sizeClass,
        // accepted at check-in, with the Customer at the counter
        termsVersionId: null,
        depositRequiredSen: depositSen,
        source: "staff",
        createdByLoginId: context.actor.id,
      },
      lines,
    };
    const made = await claimSlot(db, claim, {
      after: async (tx, { row, bay }) => {
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row.id,
            after: {
              source: "staff",
              status: row.status,
              bay: bay.code,
              start: slot.start,
              end: slot.end,
              lines,
              depositSen,
              deposit: depositSen > 0 ? (atCounter ? "counter" : "link") : null,
            },
          },
          tx,
        );
        if (atCounter) {
          const [place] = await tx.select({ companyId: branch.companyId }).from(branch).where(eq(branch.id, branchId));
          const [paid] = await tx
            .insert(payment)
            .values({
              bookingId: row.id,
              companyId: place!.companyId,
              branchId,
              kind: "deposit",
              channel: "counter",
              method: atCounter,
              amountSen: depositSen,
              status: "succeeded",
              recordedByLoginId: context.actor.id,
              paidAt: resolved.now,
              sourceKey: `counter-deposit:${row.id}`,
            })
            .returning();
          await record(
            {
              action: "payment.create",
              targetType: "payment",
              targetId: paid!.id,
              after: { kind: "deposit", method: atCounter, amountSen: depositSen, bookingId: row.id },
            },
            tx,
          );
        }
        const checkoutId = await holdOrConfirm(tx, outbox, row);
        if (checkoutId) {
          await sendDepositLink(tx, outbox, row.id, {
            link: `${config.origins.club}/pay/${checkoutId}`,
            amountSen: depositSen,
            minutes: HOLD_MINUTES,
          });
        }
        return { row, bay, checkoutId };
      },
    });
    if (!made) {
      const later = await nextStarts(
        db,
        resolved.schedule,
        startsFrom(resolved, slot.start),
        slot.start,
        resolved.bayType,
      );
      return problem(c, 409, "just-taken", { nextStarts: later });
    }

    const { row, bay, checkoutId } = made;
    return c.json(
      {
        id: row.id,
        code: row.code,
        status: row.status,
        source: "staff" as const,
        branchId,
        vehicleId,
        customerId,
        bay,
        start: slot.start.toISOString(),
        readyAt: slot.end.toISOString(),
        holdExpiresAt: holdExpiresAt?.toISOString() ?? null,
        lines,
        ...resolved.price,
        checkoutId,
        termsVersion: null,
      },
      201,
    );
  });
}
