import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { adminInspectionVisitAvailabilityRoute, adminInspectionVisitRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { actorAudit } from "../http/actor-audit.js";
import { loadBranch } from "../bookings/schedule.js";
import { claimSlot, holdOrConfirm, nextStarts } from "../bookings/service.js";
import type { Claim, Tx } from "../bookings/service.js";
import { booking, quotationRequest, service, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { MINUTE, mytDay } from "../time.js";
import { manageRefusal } from "./quotes.js";

const VISIT_MIN = 30;

class NotWaiting extends Error {}

// still waiting for its Quotation, with no visit booked or the last one missed or cancelled
async function waitingForVisit(tx: Tx, requestId: string) {
  const [request] = await tx
    .select({ status: quotationRequest.status, visitId: quotationRequest.inspectionBookingId })
    .from(quotationRequest)
    .where(eq(quotationRequest.id, requestId))
    .for("update");
  if (request!.status === "open") return true;
  if (request!.status !== "inspection_booked" || !request!.visitId) return false;
  const [visit] = await tx.select({ status: booking.status }).from(booking).where(eq(booking.id, request!.visitId));
  return visit?.status === "no_show" || visit?.status === "cancelled";
}

// a free look at the car before the Quotation, so no Deposit and confirmed at once
export function inspectionVisitRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // the request, if this actor may book for it, and the visit starts offered on a day
  async function visitDay(c: Context<AppEnv>, id: string) {
    const [request] = await db.select().from(quotationRequest).where(eq(quotationRequest.id, id));
    const refused = manageRefusal(c, request);
    if (refused) return { refused };
    const now = await clock.now();
    const { "booking.lead_minutes": leadMin } = await numberSettings(db, ["booking.lead_minutes"]);
    const schedule = await loadBranch(db, request!.branchId, now);
    const offered = (day: string) => schedule.slotsOn(day, VISIT_MIN, leadMin * MINUTE);
    return { request: request!, schedule, offered };
  }

  // the same starts the booking below accepts, with a Bay free for each
  app.openapi(adminInspectionVisitAvailabilityRoute, async (c) => {
    const { date } = c.req.valid("query");
    const found = await visitDay(c, c.req.valid("param").id);
    if (found.refused) return found.refused;
    const { schedule, offered } = found;
    const free = await schedule.withFreeBays(db, offered(date), "general");
    const hours = schedule.hoursOn(date);
    return c.json(
      {
        date,
        durationMin: VISIT_MIN,
        hours: hours ? { opensAt: hours.open.toISOString(), closesAt: hours.close.toISOString() } : null,
        starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
      },
      200,
    );
  });

  app.openapi(adminInspectionVisitRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await visitDay(c, id);
    if (found.refused) return found.refused;
    const { request, schedule } = found;
    const { branchId, customerId, vehicleId } = request;

    const start = new Date(c.req.valid("json").start);
    const offered = found.offered(mytDay(start));
    const slot = offered.find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");
    const [car] = await db.select({ sizeClass: vehicle.sizeClass }).from(vehicle).where(eq(vehicle.id, vehicleId));
    const [visit] = await db.select({ id: service.id }).from(service).where(eq(service.code, "inspection_visit"));

    const record = actorAudit(c, audit, request);
    const claim: Claim = {
      schedule,
      slot,
      bayType: "general",
      booking: {
        branchId,
        customerId,
        vehicleId,
        kind: "inspection_visit",
        status: "confirmed",
        holdExpiresAt: null,
        sizeClass: car!.sizeClass,
        depositRequiredSen: 0,
        source: "staff",
        createdByLoginId: c.get("auth").login.id,
      },
      lines: [{ serviceId: visit?.id ?? null, priceSen: 0, durationMin: VISIT_MIN }],
    };
    const made = await claimSlot(db, claim, {
      before: async (tx) => {
        if (!(await waitingForVisit(tx, id))) throw new NotWaiting();
      },
      after: async (tx, { row, bay }) => {
        await tx
          .update(quotationRequest)
          .set({ status: "inspection_booked", inspectionBookingId: row.id })
          .where(eq(quotationRequest.id, id));
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row.id,
            after: { kind: "inspection_visit", requestId: id, bay: bay.code, start: slot.start, end: slot.end },
          },
          tx,
        );
        await holdOrConfirm(tx, outbox, row);
        return { row, bay };
      },
    }).catch((e: unknown) => {
      if (e instanceof NotWaiting) return "not-waiting" as const;
      throw e;
    });
    if (made === "not-waiting") return problem(c, 409, "conflict");
    if (!made) {
      return problem(c, 409, "just-taken", {
        nextStarts: await nextStarts(db, schedule, offered, slot.start, "general"),
      });
    }

    const { row, bay } = made;
    return c.json(
      {
        id: row.id,
        code: row.code,
        kind: row.kind,
        status: row.status,
        branchId: row.branchId,
        bay,
        start: slot.start.toISOString(),
        readyAt: slot.end.toISOString(),
      },
      201,
    );
  });
}
