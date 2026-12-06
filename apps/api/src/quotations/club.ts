import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, desc, eq, gt, inArray, or } from "drizzle-orm";
import {
  clubQuotationAcceptRoute,
  clubQuotationAvailabilityRoute,
  clubQuotationDeclineRoute,
  clubQuotationRequestCreateRoute,
  clubQuotationRequestsRoute,
  clubQuotationRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import { newToken, sha256 } from "../auth/tokens.js";
import { bookingAudit } from "../bookings/audit.js";
import { HOLD_MINUTES, holdOrConfirm, newBookingCode } from "../bookings/routes.js";
import { loadBranch } from "../bookings/schedule.js";
import type { Slot } from "../bookings/schedule.js";
import { currentTerms } from "../bookings/terms.js";
import type { Db } from "../db/client.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import {
  bayClaim,
  booking,
  bookingLine,
  branch,
  branchHours,
  ownershipTransfer,
  quotation,
  quotationLine,
  quotationRequest,
  termsAcceptance,
  vehicle,
} from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { MINUTE, mytDay } from "../time.js";
import { acceptQuotation } from "./accepted.js";
import { depositFor, isOpen, latestQuotations, quotationView, statusAt } from "./quotes.js";

type Ctx = Context<AppEnv>;
type Found = { q: typeof quotation.$inferSelect; request: typeof quotationRequest.$inferSelect };

class Closed extends Error {}
class JustTaken extends Error {}

// "days needed" means that many full days of the Branch's opening hours
async function workMinutesOn(db: Pick<Db, "select">, branchId: string, day: string, daysNeeded: number) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const [h] = await db
    .select({ opensAt: branchHours.opensAt, closesAt: branchHours.closesAt })
    .from(branchHours)
    .where(and(eq(branchHours.branchId, branchId), eq(branchHours.weekday, weekday)));
  if (!h?.opensAt || !h.closesAt) return 0;
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return (minutes(h.closesAt) - minutes(h.opensAt)) * daysNeeded;
}

// whole minutes shared out over the lines, which run one after another
const shareOut = (total: number, parts: number) =>
  Array.from({ length: parts }, (_, i) => Math.floor((total * (i + 1)) / parts) - Math.floor((total * i) / parts));

// a live hold or a Booking already made from this Quotation
const takenUp = (quotationId: string, now: Date) =>
  and(
    eq(booking.quotationId, quotationId),
    or(
      and(eq(booking.status, "tentative"), gt(booking.holdExpiresAt, now)),
      inArray(booking.status, ["confirmed", "checked_in"]),
    ),
  );

export function clubQuotationRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // someone else's Quotation looks the same as one that isn't there
  async function findOwn(c: Ctx, id: string, permission: Permission): Promise<Found | undefined> {
    const [row] = await db
      .select({ q: quotation, request: quotationRequest })
      .from(quotation)
      .innerJoin(quotationRequest, eq(quotationRequest.id, quotation.requestId))
      .where(eq(quotation.id, id));
    return row && can(c.get("member"), permission, { customerId: row.request.customerId }).ok ? row : undefined;
  }

  const notOpen = (c: Ctx, q: Found["q"], now: Date) =>
    statusAt(q, now) === "expired" ? problem(c, 409, "quotation-expired") : problem(c, 409, "quotation-closed");

  async function startsFor({ q, request }: Found, day: string, now: Date) {
    const { "booking.lead_minutes": leadMin } = await numberSettings(db, ["booking.lead_minutes"]);
    const workMin = await workMinutesOn(db, request.branchId, day, q.daysNeeded);
    const schedule = await loadBranch(db, request.branchId, now);
    return { schedule, slots: workMin > 0 ? schedule.slotsOn(day, workMin, leadMin * MINUTE) : [], workMin };
  }

  app.openapi(clubQuotationRequestCreateRoute, async (c) => {
    const { branchId, vehicleId, coverage } = c.req.valid("json");
    const [car] = await db.select().from(vehicle).where(eq(vehicle.id, vehicleId));
    const customerId = car?.ownerCustomerId;
    if (!customerId || !can(c.get("member"), "quotation.request", { customerId }).ok) {
      return problem(c, 404, "not-found");
    }
    const [place] = await db.select({ doesFilm: branch.doesFilm }).from(branch).where(eq(branch.id, branchId));
    if (!place) return problem(c, 404, "not-found");
    if (!place.doesFilm) return problem(c, 422, "no-film-here");
    const [held] = await db
      .select({ id: ownershipTransfer.id })
      .from(ownershipTransfer)
      .where(and(eq(ownershipTransfer.vehicleId, vehicleId), eq(ownershipTransfer.status, "held")))
      .limit(1);
    if (held) return problem(c, 409, "vehicle-held");

    const [row] = await db
      .insert(quotationRequest)
      .values({ branchId, customerId, vehicleId, coverage, status: "open" })
      .returning();
    const { id, status, createdAt } = row!;
    return c.json(
      { id, status, branchId, vehicleId, coverage, createdAt: createdAt.toISOString(), quotation: null },
      201,
    );
  });

  app.openapi(clubQuotationRequestsRoute, async (c) => {
    const customerId = c.get("member").customerId!;
    const rows = await db
      .select()
      .from(quotationRequest)
      .where(eq(quotationRequest.customerId, customerId))
      .orderBy(desc(quotationRequest.createdAt), desc(quotationRequest.id));
    const latest = await latestQuotations(
      db,
      rows.map((r) => r.id),
      await clock.now(),
    );
    const requests = rows.map((r) => ({
      id: r.id,
      status: r.status,
      branchId: r.branchId,
      vehicleId: r.vehicleId,
      coverage: r.coverage,
      createdAt: r.createdAt.toISOString(),
      quotation: latest.get(r.id) ?? null,
    }));
    return c.json({ requests }, 200);
  });

  app.openapi(clubQuotationRoute, async (c) => {
    const found = await findOwn(c, c.req.valid("param").id, "club.view");
    if (!found) return problem(c, 404, "not-found");
    return c.json((await quotationView(db, found.q.id, await clock.now()))!, 200);
  });

  app.openapi(clubQuotationAvailabilityRoute, async (c) => {
    const found = await findOwn(c, c.req.valid("param").id, "booking.create");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    if (!isOpen(found.q, now)) return notOpen(c, found.q, now);
    const { date } = c.req.valid("query");
    const { schedule, slots } = await startsFor(found, date, now);
    const free = await schedule.withFreeBays(db, slots, "film");
    return c.json(
      {
        date,
        daysNeeded: found.q.daysNeeded,
        starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
        totalSen: found.q.totalSen,
        depositSen: await depositFor(db, found.q.totalSen),
        holdMinutes: HOLD_MINUTES,
      },
      200,
    );
  });

  app.openapi(clubQuotationAcceptRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await findOwn(c, id, "booking.create");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    if (!isOpen(found.q, now)) return notOpen(c, found.q, now);
    const { q, request } = found;
    const { customerId } = request;

    const [car] = await db.select().from(vehicle).where(eq(vehicle.id, request.vehicleId));
    if (car?.ownerCustomerId !== customerId) return problem(c, 404, "not-found");
    const [heldCar] = await db
      .select({ id: ownershipTransfer.id })
      .from(ownershipTransfer)
      .where(and(eq(ownershipTransfer.vehicleId, car.id), eq(ownershipTransfer.status, "held")))
      .limit(1);
    if (heldCar) return problem(c, 409, "vehicle-held");

    const { start: startAt, acceptTermsVersion } = c.req.valid("json");
    const start = new Date(startAt);
    const { schedule, slots, workMin } = await startsFor(found, mytDay(start), now);
    const slot = slots.find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");
    const terms = await currentTerms(db, customerId, now);
    if (terms && !terms.acceptedAt && acceptTermsVersion !== terms.version) {
      return problem(c, 422, "terms-not-accepted");
    }

    const depositSen = await depositFor(db, q.totalSen);
    const holdExpiresAt = depositSen > 0 ? new Date(now.getTime() + HOLD_MINUTES * MINUTE) : null;
    const record = bookingAudit(c, audit, request);
    const made = await db
      .transaction(async (tx) => {
        const [locked] = await tx.select().from(quotation).where(eq(quotation.id, id)).for("update");
        if (!isOpen(locked!, now)) throw new Closed();
        const [taken] = await tx.select({ id: booking.id }).from(booking).where(takenUp(id, now)).limit(1);
        if (taken) throw new Closed();
        const [free] = await schedule.withFreeBays(tx, [slot], "film");
        if (!free) throw new JustTaken();
        const timeRange = `[${slot.start.toISOString()},${slot.end.toISOString()})`;
        if (terms && !terms.acceptedAt) {
          await tx
            .insert(termsAcceptance)
            .values({ customerId, termsVersionId: terms.id, acceptedAt: now, channel: "online" })
            .onConflictDoNothing();
        }
        const [row] = await tx
          .insert(booking)
          .values({
            code: newBookingCode(),
            branchId: request.branchId,
            bayId: free.bay.id,
            timeRange,
            customerId,
            vehicleId: car.id,
            kind: "quotation_work",
            status: holdExpiresAt ? "tentative" : "confirmed",
            holdExpiresAt,
            sizeClass: car.sizeClass,
            termsVersionId: terms?.id ?? null,
            quotationId: id,
            depositRequiredSen: depositSen,
            source: "online",
            createdByLoginId: c.get("auth").login.id,
            qrTokenHash: sha256(newToken()),
          })
          .returning();
        const quoted = await tx
          .select()
          .from(quotationLine)
          .where(eq(quotationLine.quotationId, id))
          .orderBy(quotationLine.id);
        const minutes = shareOut(workMin, quoted.length);
        const lines = quoted.map((l, i) => ({
          bookingId: row!.id,
          seq: i + 1,
          serviceId: l.serviceId,
          quotationLineId: l.id,
          priceSen: l.priceSen,
          durationMin: minutes[i]!,
        }));
        await tx.insert(bookingLine).values(lines);
        await tx.insert(bayClaim).values({ bayId: free.bay.id, timeRange, bookingId: row!.id });
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row!.id,
            after: {
              status: row!.status,
              quotationId: id,
              bay: free.bay.code,
              start: slot.start,
              end: slot.end,
              depositSen,
            },
          },
          tx,
        );
        const checkoutId = await holdOrConfirm(tx, outbox, row!);
        if (!checkoutId) await acceptQuotation(tx, id, record);
        return { row: row!, bay: free.bay, checkoutId };
      })
      .catch((e: unknown) => {
        if (e instanceof Closed) return "closed" as const;
        if (e instanceof JustTaken || isExclusionViolation(e) || isDeadlock(e)) return undefined;
        throw e;
      });
    if (made === "closed") return problem(c, 409, "quotation-closed");
    if (!made) {
      const later = (s: Slot) => s.start > slot.start;
      const free = await schedule.withFreeBays(db, slots.filter(later), "film");
      return problem(c, 409, "just-taken", { nextStarts: free.slice(0, 3).map((s) => s.start.toISOString()) });
    }

    const { row, bay, checkoutId } = made;
    return c.json(
      {
        id: row.id,
        code: row.code,
        kind: row.kind,
        status: row.status,
        branchId: row.branchId,
        vehicleId: row.vehicleId,
        bay,
        start: slot.start.toISOString(),
        readyAt: slot.end.toISOString(),
        holdExpiresAt: holdExpiresAt?.toISOString() ?? null,
        totalSen: q.totalSen,
        depositSen,
        checkoutId,
        termsVersion: terms?.version ?? null,
      },
      201,
    );
  });

  app.openapi(clubQuotationDeclineRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await findOwn(c, id, "quotation.request");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    if (!isOpen(found.q, now)) return notOpen(c, found.q, now);

    const record = bookingAudit(c, audit, found.request);
    const declined = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(quotation).where(eq(quotation.id, id)).for("update");
      if (!isOpen(locked!, now)) return false;
      // a Deposit being paid right now settles it first
      const [taken] = await tx.select({ id: booking.id }).from(booking).where(takenUp(id, now)).limit(1);
      if (taken) return false;
      await tx.update(quotation).set({ status: "declined" }).where(eq(quotation.id, id));
      await tx.update(quotationRequest).set({ status: "closed" }).where(eq(quotationRequest.id, found.request.id));
      await record(
        {
          action: "quotation.decline",
          targetType: "quotation",
          targetId: id,
          before: { status: "issued" },
          after: { status: "declined" },
        },
        tx,
      );
      return true;
    });
    if (!declined) return problem(c, 409, "quotation-closed");
    return c.json((await quotationView(db, id, now))!, 200);
  });
}
