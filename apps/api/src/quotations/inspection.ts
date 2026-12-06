import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { adminInspectionVisitRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { newToken, sha256 } from "../auth/tokens.js";
import { bookingAudit } from "../bookings/audit.js";
import { holdOrConfirm, newBookingCode } from "../bookings/routes.js";
import { loadBranch } from "../bookings/schedule.js";
import type { Slot } from "../bookings/schedule.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import { bayClaim, booking, bookingLine, quotationRequest, service, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { mytDay } from "../time.js";
import { mayManage } from "./quotes.js";

const VISIT_MIN = 30;

class NotWaiting extends Error {}
class JustTaken extends Error {}

// a free look at the car before the Quotation, so no Deposit and confirmed at once
export function inspectionVisitRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  app.openapi(adminInspectionVisitRoute, async (c) => {
    const { id } = c.req.valid("param");
    const [request] = await db.select().from(quotationRequest).where(eq(quotationRequest.id, id));
    if (!request) return problem(c, 404, "not-found");
    if (!mayManage(c, request)) return problem(c, 403, "forbidden");

    const now = await clock.now();
    const schedule = await loadBranch(db, request.branchId, now);
    const start = new Date(c.req.valid("json").start);
    const offered = (day: Date) => schedule.slotsOn(mytDay(day), VISIT_MIN, 0);
    const slot = offered(start).find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");
    const [car] = await db
      .select({ sizeClass: vehicle.sizeClass })
      .from(vehicle)
      .where(eq(vehicle.id, request.vehicleId));
    const [visit] = await db.select({ id: service.id }).from(service).where(eq(service.code, "inspection_visit"));

    const record = bookingAudit(c, audit, request);
    const made = await db
      .transaction(async (tx) => {
        const [locked] = await tx
          .select({ status: quotationRequest.status })
          .from(quotationRequest)
          .where(eq(quotationRequest.id, id))
          .for("update");
        if (locked!.status !== "open") throw new NotWaiting();
        const [free] = await schedule.withFreeBays(tx, [slot], "general");
        if (!free) throw new JustTaken();
        const timeRange = `[${slot.start.toISOString()},${slot.end.toISOString()})`;
        const [row] = await tx
          .insert(booking)
          .values({
            code: newBookingCode(),
            branchId: request.branchId,
            bayId: free.bay.id,
            timeRange,
            customerId: request.customerId,
            vehicleId: request.vehicleId,
            kind: "inspection_visit",
            status: "confirmed",
            holdExpiresAt: null,
            sizeClass: car!.sizeClass,
            depositRequiredSen: 0,
            source: "staff",
            createdByLoginId: c.get("auth").login.id,
            qrTokenHash: sha256(newToken()),
          })
          .returning();
        await tx
          .insert(bookingLine)
          .values({ bookingId: row!.id, seq: 1, serviceId: visit?.id ?? null, priceSen: 0, durationMin: VISIT_MIN });
        await tx.insert(bayClaim).values({ bayId: free.bay.id, timeRange, bookingId: row!.id });
        await tx.update(quotationRequest).set({ status: "inspection_booked" }).where(eq(quotationRequest.id, id));
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row!.id,
            after: { kind: "inspection_visit", requestId: id, bay: free.bay.code, start: slot.start, end: slot.end },
          },
          tx,
        );
        await holdOrConfirm(tx, outbox, row!);
        return { row: row!, bay: free.bay };
      })
      .catch((e: unknown) => {
        if (e instanceof NotWaiting) return "not-waiting" as const;
        if (e instanceof JustTaken || isExclusionViolation(e) || isDeadlock(e)) return undefined;
        throw e;
      });
    if (made === "not-waiting") return problem(c, 409, "conflict");
    if (!made) {
      const later = (s: Slot) => s.start > slot.start;
      const free = await schedule.withFreeBays(db, offered(start).filter(later), "general");
      return problem(c, 409, "just-taken", { nextStarts: free.slice(0, 3).map((s) => s.start.toISOString()) });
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
