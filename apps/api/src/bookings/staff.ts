import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { v7 } from "uuid";
import type { z } from "zod";
import {
  adminBookingAvailabilityRoute,
  adminBookingCustomerRoute,
  adminBookingOptionsRoute,
  staffBookingCreateRoute,
} from "@wg/contract";
import type { StaffNewCustomer } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Config } from "../config.js";
import { customerByPhone, garageOf, newCustomerRow } from "../customers.js";
import { branch, customer, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import type { ProblemSlug } from "../http/problem.js";
import { normalisePlate, tidyPlate, vehiclesWithPlate } from "../plate.js";
import { MINUTE } from "../time.js";
import { sendDepositLink } from "./confirmed.js";
import { takeCounterDeposit } from "./deposits.js";
import { bookingRequests, HOLD_MINUTES, lineFields, offeredStart, startsFrom } from "./request.js";
import type { BookedVehicle } from "./request.js";
import { claimSlot, holdOrConfirm, nextStarts } from "./service.js";
import type { Claim, Tx } from "./service.js";

type Ctx = Context<AppEnv>;
type NewCustomer = z.infer<typeof StaffNewCustomer>;
// a Vehicle in a Garage, or the Size Class of the one a new Customer brings
type BookingFor = { vehicleId: string } | { sizeClass: NewCustomer["vehicle"]["sizeClass"] };

const bookingFor = ({ vehicleId, sizeClass }: { vehicleId?: string | undefined; sizeClass?: string | undefined }) =>
  (vehicleId ? { vehicleId } : { sizeClass }) as BookingFor;

// thrown inside the Booking's transaction, so nothing of the new Customer is kept
class Refused extends Error {
  constructor(
    readonly status: 409 | 422,
    readonly slug: ProblemSlug,
  ) {
    super(slug);
  }
}

// the new Customer and their Vehicle; the plate follows the rules for adding a Vehicle
async function addCustomer(
  tx: Tx,
  record: ActorAudit,
  fresh: NewCustomer,
  ids: { customerId: string; vehicleId: string },
  now: Date,
) {
  const [made] = await tx
    .insert(customer)
    .values(
      newCustomerRow(
        { id: ids.customerId, phone: fresh.phone, name: fresh.name, messageLanguage: fresh.messageLanguage },
        now,
      ),
    )
    .onConflictDoNothing({ target: customer.phone })
    .returning({ id: customer.id });
  if (!made) throw new Refused(409, "customer-exists");
  await record(
    {
      action: "customer.create",
      targetType: "customer",
      targetId: made.id,
      after: { via: "staff_booking", messageLanguage: fresh.messageLanguage },
    },
    tx,
  );

  const plate = tidyPlate(fresh.vehicle.plate);
  const found = await vehiclesWithPlate(tx, normalisePlate(plate));
  // Stock is sold through the showroom, and the refusal doesn't say so
  if (found.some((v) => v.isStock)) throw new Refused(422, "vehicle-not-addable");
  // a held claim couldn't be booked until Front Desk confirms it, so the plate is refused instead
  if (found.length) throw new Refused(409, "plate-taken");
  const details = { plate, make: fresh.vehicle.make, model: fresh.vehicle.model, sizeClass: fresh.vehicle.sizeClass };
  await tx.insert(vehicle).values({ id: ids.vehicleId, ...details, ownerCustomerId: made.id, isStock: false });
  await record({ action: "vehicle.add", targetType: "vehicle", targetId: ids.vehicleId, after: details }, tx);
}

// Bookings staff make for a Customer at the counter; the Booking Terms wait for check-in, with the Customer there
export function staffBookingRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, audit, outbox } = deps;
  const requests = bookingRequests(deps);

  // the actor's own Branch, for a Customer who isn't their own, or for a new one
  async function staffContext(c: Ctx, branchId: string, booking: BookingFor) {
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "booking.staffCreate", { branchId }).ok) return { refused: problem(c, 403, "forbidden") };
    if (!("vehicleId" in booking)) {
      if (!can(actor, "customer.create", { branchId }).ok) return { refused: problem(c, 403, "forbidden") };
      const fresh: BookedVehicle = { id: null, ownerCustomerId: null, sizeClass: booking.sizeClass };
      const context = await requests.menuContext(c, branchId, fresh);
      if ("refused" in context) return { refused: context.refused };
      return { ...context, actor };
    }
    const [booked] = await db.select().from(vehicle).where(eq(vehicle.id, booking.vehicleId));
    const ownerCustomerId = booked?.ownerCustomerId;
    if (!booked || !ownerCustomerId) return { refused: problem(c, 404, "not-found") };
    if (!can(actor, "booking.staffCreate", { branchId, customerId: ownerCustomerId }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const context = await requests.menuContext<BookedVehicle>(c, branchId, { ...booked, ownerCustomerId });
    if ("refused" in context) return { refused: context.refused };
    return { ...context, actor };
  }

  // who Front Desk is booking for, and what they can book it on; each find is audited
  app.openapi(adminBookingCustomerRoute, async (c) => {
    const { branchId, phone } = c.req.valid("json");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "booking.staffCreate", { branchId }).ok) return problem(c, 403, "forbidden");
    const [[place], found] = await Promise.all([
      db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId)),
      customerByPhone(db, phone),
    ]);
    if (!place || !found) return problem(c, 404, "not-found");
    if (!can(actor, "booking.staffCreate", { branchId, customerId: found.id }).ok) return problem(c, 403, "forbidden");
    await actorAudit(c, audit, { branchId, customerId: found.id })(
      { action: "customer.view", targetType: "customer", targetId: found.id, after: { via: "staff_booking" } },
      db,
    );
    const vehicles = await garageOf(db, found.id);
    return c.json({ customer: { id: found.id, name: found.name, phone: found.phone }, vehicles }, 200);
  });

  app.openapi(adminBookingOptionsRoute, async (c) => {
    const { branchId, ...who } = c.req.valid("query");
    const context = await staffContext(c, branchId, bookingFor(who));
    if ("refused" in context) return context.refused;
    return c.json(await requests.options(context), 200);
  });

  app.openapi(adminBookingAvailabilityRoute, async (c) => {
    const { branchId, serviceIds, date, ...who } = c.req.valid("query");
    const context = await staffContext(c, branchId, bookingFor(who));
    if ("refused" in context) return context.refused;
    const resolved = await requests.resolve(c, context, serviceIds);
    if ("refused" in resolved) return resolved.refused;
    return c.json(await requests.availability(resolved, date), 200);
  });

  app.openapi(staffBookingCreateRoute, async (c) => {
    const { branchId, vehicleId, newCustomer, serviceIds, start, deposit = { via: "link" } } = c.req.valid("json");
    const context = await staffContext(
      c,
      branchId,
      bookingFor({ vehicleId, sizeClass: newCustomer?.vehicle.sizeClass }),
    );
    if ("refused" in context) return context.refused;
    const resolved = await requests.resolve(c, context, serviceIds);
    if ("refused" in resolved) return resolved.refused;
    const slot = offeredStart(resolved, new Date(start));
    if (!slot) return problem(c, 422, "start-not-offered");

    // a new Customer's rows are made with the Booking, so their ids are picked now
    const customerId = resolved.vehicle.ownerCustomerId ?? v7();
    const bookedVehicleId = resolved.vehicle.id ?? v7();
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
        vehicleId: bookedVehicleId,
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
    const ids = { customerId, vehicleId: bookedVehicleId };
    const made = await claimSlot(db, claim, {
      ...(newCustomer ? { before: (tx: Tx) => addCustomer(tx, record, newCustomer, ids, resolved.now) } : {}),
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
          await takeCounterDeposit(tx, record, {
            booking: row,
            method: atCounter,
            amountSen: depositSen,
            recordedByLoginId: context.actor.id,
            paidAt: resolved.now,
          });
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
    }).catch((e: unknown) => {
      if (e instanceof Refused) return e;
      throw e;
    });
    if (made instanceof Refused) return problem(c, made.status, made.slug);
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
        vehicleId: bookedVehicleId,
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
