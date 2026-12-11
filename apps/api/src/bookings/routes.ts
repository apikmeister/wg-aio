import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { bookingAvailabilityRoute, bookingCreateRoute, bookingOptionsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { lastBranchId, memberBranchById } from "../branches/lookups.js";
import { termsAcceptance, vehicle } from "../db/schema/index.js";
import { memberCustomerId } from "../club/member.js";
import { problem } from "../http/problem.js";
import { MINUTE } from "../time.js";
import { actorAudit } from "../http/actor-audit.js";
import { bookingRequests, HOLD_MINUTES, lineFields, offeredStart, startsFrom } from "./request.js";
import { claimHeldBy, claimSlot, holdOrConfirm, nextStarts } from "./service.js";
import type { Claim } from "./service.js";
import { currentTerms } from "./terms.js";

type Ctx = Context<AppEnv>;
type BookingRequest = { branchId: string; vehicleId: string; serviceIds: string[] };

export function bookingRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  const requests = bookingRequests(deps);

  // someone else's Vehicle, or no Vehicle at all, looks the same from outside
  async function ownVehicle(c: Ctx, vehicleId: string) {
    const member = c.get("member");
    const [booked] = await db.select().from(vehicle).where(eq(vehicle.id, vehicleId));
    const ownerCustomerId = booked?.ownerCustomerId;
    if (!booked || !ownerCustomerId || !can(member, "booking.create", { customerId: ownerCustomerId }).ok) {
      if (booked && (await claimHeldBy(db, booked.id, member.customerId))) {
        return { refused: problem(c, 409, "vehicle-held") };
      }
      return { refused: problem(c, 404, "not-found") };
    }
    return { vehicle: { ...booked, ownerCustomerId } };
  }

  async function bookingContext(c: Ctx, { branchId, vehicleId }: Omit<BookingRequest, "serviceIds">) {
    const own = await ownVehicle(c, vehicleId);
    if ("refused" in own) return { refused: own.refused };
    return requests.menuContext(c, branchId, own.vehicle);
  }

  async function resolveBookingRequest(c: Ctx, request: BookingRequest) {
    const context = await bookingContext(c, request);
    if ("refused" in context) return { refused: context.refused };
    return requests.resolve(c, context, request.serviceIds);
  }

  app.openapi(bookingCreateRoute, async (c) => {
    const { start: startAt, acceptTermsVersion, ...request } = c.req.valid("json");
    const resolved = await resolveBookingRequest(c, request);
    if ("refused" in resolved) return resolved.refused;
    const customerId = resolved.vehicle.ownerCustomerId;
    const slot = offeredStart(resolved, new Date(startAt));
    if (!slot) return problem(c, 422, "start-not-offered");
    const terms = await currentTerms(db, customerId, resolved.now);
    if (terms && !terms.acceptedAt && acceptTermsVersion !== terms.version) {
      return problem(c, 422, "terms-not-accepted");
    }

    const loginId = c.get("auth").login.id;
    const record = actorAudit(c, audit, { branchId: resolved.branchId, customerId });
    const { depositSen } = resolved.price;
    const holdExpiresAt = depositSen > 0 ? new Date(resolved.now.getTime() + HOLD_MINUTES * MINUTE) : null;
    const lines = lineFields(resolved);
    const claim: Claim = {
      schedule: resolved.schedule,
      slot,
      bayType: resolved.bayType,
      booking: {
        branchId: resolved.branchId,
        customerId,
        vehicleId: resolved.vehicle.id,
        kind: "service",
        status: holdExpiresAt ? "tentative" : "confirmed",
        holdExpiresAt,
        sizeClass: resolved.vehicle.sizeClass,
        termsVersionId: terms?.id ?? null,
        depositRequiredSen: depositSen,
        source: "online",
        createdByLoginId: loginId,
      },
      lines,
    };
    const made = await claimSlot(db, claim, {
      before: async (tx) => {
        if (terms && !terms.acceptedAt) {
          await tx
            .insert(termsAcceptance)
            .values({ customerId, termsVersionId: terms.id, acceptedAt: resolved.now, channel: "online" })
            .onConflictDoNothing();
        }
      },
      after: async (tx, { row, bay }) => {
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row.id,
            after: { status: row.status, bay: bay.code, start: slot.start, end: slot.end, lines, depositSen },
          },
          tx,
        );
        return { row, bay, checkoutId: await holdOrConfirm(tx, outbox, row) };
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
        branchId: row.branchId,
        vehicleId: row.vehicleId,
        bay,
        start: slot.start.toISOString(),
        readyAt: slot.end.toISOString(),
        holdExpiresAt: holdExpiresAt?.toISOString() ?? null,
        lines,
        ...resolved.price,
        checkoutId,
        termsVersion: terms?.version ?? null,
      },
      201,
    );
  });

  // with no Branch asked for, the one the Member last used
  app.openapi(bookingOptionsRoute, async (c) => {
    const { vehicleId, branchId: asked } = c.req.valid("query");
    const own = await ownVehicle(c, vehicleId);
    if ("refused" in own) return own.refused;
    const lastBranch = await lastBranchId(db, memberCustomerId(c), await clock.now());
    const branchId = asked ?? lastBranch;
    if (!branchId) {
      return problem(c, 400, "validation", { errors: [{ path: "branchId", message: "Pick a Branch" }] });
    }
    const branch = await memberBranchById(db, branchId);
    if (!branch) return problem(c, 404, "not-found");
    const context = await requests.menuContext(c, branchId, own.vehicle);
    if ("refused" in context) return context.refused;
    return c.json({ ...(await requests.options(context)), branch, lastBranchId: lastBranch }, 200);
  });

  app.openapi(bookingAvailabilityRoute, async (c) => {
    const { date, ...request } = c.req.valid("query");
    const resolved = await resolveBookingRequest(c, request);
    if ("refused" in resolved) return resolved.refused;
    return c.json(await requests.availability(resolved, date), 200);
  });
}
