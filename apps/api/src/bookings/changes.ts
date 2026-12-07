import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  adminBookingCancelRoute,
  adminBookingRescheduleRoute,
  adminBookingRoute,
  adminRescheduleAvailabilityRoute,
  clubBookingCancelRoute,
  clubBookingRescheduleRoute,
  clubBookingRoute,
  clubRescheduleAvailabilityRoute,
} from "@wg/contract";
import type { LocalText } from "@wg/contract";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import {
  bay,
  bayClaim,
  booking,
  bookingLine,
  bookingTermsVersion,
  branch,
  customer,
  onlineCheckout,
  payment,
  quotationLine,
  service,
  vehicle,
} from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import { bookingWork } from "../scheduling/work.js";
import { numberSettings } from "../settings.js";
import { MINUTE } from "../time.js";
import { sendBookingConfirmed } from "./confirmed.js";
import { paidDeposits, refundDeposits } from "./deposits.js";
import { offeredStart, startsFrom } from "./request.js";
import { loadBranch } from "./schedule.js";
import { nextStarts } from "./service.js";
import { bookingTerms } from "./terms.js";

type Ctx = Context<AppEnv>;
type Row = typeof booking.$inferSelect;
type Found = { row: Row; start: Date; end: Date };
// who is acting: the Customer on the Member App, or staff on the Admin Portal
type Acting = Found & { staff: boolean; actorId: string; record: ActorAudit };

// still waiting for its visit: confirmed, or held while its Deposit is paid
const isOpen = (row: Pick<Row, "status" | "holdExpiresAt">, now: Date) =>
  row.status === "confirmed" || (row.status === "tentative" && !!row.holdExpiresAt && row.holdExpiresAt > now);

// whoever may book for the Branch may read its Bookings
const READ: Permission = "booking.staffCreate";

export function bookingChangeRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  async function load(id: string): Promise<Found | undefined> {
    const [found] = await db
      .select({
        row: booking,
        start: sql<string>`lower(${booking.timeRange})`,
        end: sql<string>`upper(${booking.timeRange})`,
      })
      .from(booking)
      .where(eq(booking.id, id));
    return found && { row: found.row, start: new Date(found.start), end: new Date(found.end) };
  }

  // someone else's Booking looks the same as one that isn't there
  async function asMember(c: Ctx, id: string, permission: Permission) {
    const found = await load(id);
    const member = c.get("member");
    if (!found || !can(member, permission, { customerId: found.row.customerId }).ok) {
      return { refused: problem(c, 404, "not-found") };
    }
    const acting: Acting = { ...found, staff: false, actorId: member.id, record: actorAudit(c, audit, found.row) };
    return acting;
  }

  // own Branch only, and never the actor's own linked Customer
  async function asStaff(c: Ctx, id: string, permission: Permission) {
    const found = await load(id);
    if (!found) return { refused: problem(c, 404, "not-found") };
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, permission, { branchId: found.row.branchId, customerId: found.row.customerId }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const acting: Acting = { ...found, staff: true, actorId: actor.id, record: actorAudit(c, audit, found.row) };
    return acting;
  }

  // the cut-off from the Booking's Terms, and what a cancel now would do with the Deposit
  async function cancelling({ row, start }: Found, now: Date) {
    const terms = await bookingTerms(db, row.termsVersionId, now);
    const cutoffAt = terms.cutoffAt(start);
    const inside = now >= cutoffAt;
    const paidSen = (await paidDeposits(db, row.id)).reduce((sum, p) => sum + p.amountSen, 0);
    const keep = terms.keepsOnCancel(inside);
    const outcome = paidSen === 0 ? null : keep ? ("kept" as const) : ("refunded" as const);
    return { terms, cutoffAt, inside, paidSen, outcome, refundSen: outcome === "refunded" ? paidSen : 0 };
  }

  async function memberView(found: Found, staff: boolean, now: Date) {
    const { row, start, end } = found;
    const [[place], [car], lines, [checkout], [terms], state] = await Promise.all([
      db
        .select({ id: branch.id, code: branch.code, name: branch.name })
        .from(branch)
        .where(eq(branch.id, row.branchId)),
      db
        .select({
          id: vehicle.id,
          plate: vehicle.plate,
          make: vehicle.make,
          model: vehicle.model,
          sizeClass: vehicle.sizeClass,
        })
        .from(vehicle)
        .where(eq(vehicle.id, row.vehicleId)),
      db
        .select({
          serviceId: bookingLine.serviceId,
          serviceName: service.name,
          description: quotationLine.description,
          priceSen: bookingLine.priceSen,
          durationMin: bookingLine.durationMin,
        })
        .from(bookingLine)
        .leftJoin(service, eq(service.id, bookingLine.serviceId))
        .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
        .where(eq(bookingLine.bookingId, row.id))
        .orderBy(asc(bookingLine.seq)),
      db
        .select({ id: onlineCheckout.id })
        .from(onlineCheckout)
        .where(and(eq(onlineCheckout.bookingId, row.id), eq(onlineCheckout.status, "open"))),
      row.termsVersionId
        ? db
            .select({ version: bookingTermsVersion.version })
            .from(bookingTermsVersion)
            .where(eq(bookingTermsVersion.id, row.termsVersionId))
        : Promise.resolve([]),
      cancelling(found, now),
    ]);
    const open = isOpen(row, now);
    const mayChange = staff || !state.inside;
    const canCancel = open && mayChange;
    return {
      id: row.id,
      code: row.code,
      kind: row.kind,
      status: row.status,
      source: row.source,
      branch: { id: place!.id, code: place!.code, name: place!.name as z.infer<typeof LocalText> },
      vehicle: car!,
      start: start.toISOString(),
      readyAt: end.toISOString(),
      holdExpiresAt: row.status === "tentative" ? (row.holdExpiresAt?.toISOString() ?? null) : null,
      lines: lines.map((l) => ({
        serviceId: l.serviceId,
        name: (l.serviceName ?? l.description ?? { en: "" }) as z.infer<typeof LocalText>,
        priceSen: l.priceSen,
        durationMin: l.durationMin,
      })),
      deposit: {
        requiredSen: row.depositRequiredSen,
        paidSen: state.paidSen,
        outcome: row.depositOutcome,
        checkoutId: open && checkout ? checkout.id : null,
      },
      termsVersion: terms?.version ?? null,
      cutoff: { at: state.cutoffAt.toISOString(), hours: state.terms.cutoffHours, passed: state.inside },
      ifCancelled: canCancel ? { depositOutcome: state.outcome, refundSen: state.refundSen } : null,
      canReschedule: row.status === "confirmed" && mayChange,
      canCancel,
    };
  }

  // staff also see the Bay, the Customer's phone and the payments
  async function staffView(found: Found, now: Date) {
    const { row } = found;
    const [base, [onBay], [owner], payments] = await Promise.all([
      memberView(found, true, now),
      db.select({ id: bay.id, code: bay.code, type: bay.type }).from(bay).where(eq(bay.id, row.bayId)),
      db
        .select({ id: customer.id, name: customer.name, phone: customer.phone })
        .from(customer)
        .where(eq(customer.id, row.customerId)),
      db
        .select({
          id: payment.id,
          kind: payment.kind,
          channel: payment.channel,
          method: payment.method,
          amountSen: payment.amountSen,
          paidAt: payment.paidAt,
        })
        .from(payment)
        .where(eq(payment.bookingId, row.id))
        .orderBy(asc(payment.paidAt), asc(payment.id)),
    ]);
    return {
      ...base,
      bay: onBay!,
      customer: owner!,
      payments: payments.map((p) => ({ ...p, paidAt: p.paidAt.toISOString() })),
    };
  }

  // the Booking's work, timed by the Branch's calendar and the usual lead time
  async function timing(row: Row, now: Date) {
    const [work, schedule, settings] = await Promise.all([
      bookingWork(db, row.id),
      loadBranch(db, row.branchId, now),
      numberSettings(db, ["booking.lead_minutes"]),
    ]);
    return { ...work, now, schedule, leadMs: settings["booking.lead_minutes"] * MINUTE };
  }

  async function rescheduleStarts(acting: Acting, date: string) {
    const now = await clock.now();
    const at = await timing(acting.row, now);
    const slots = at.schedule.slotsOn(date, at.workMin, at.leadMs);
    const free = await at.schedule.withFreeBays(db, slots, at.bayType, undefined, acting.row.id);
    const hours = at.schedule.hoursOn(date);
    return {
      date,
      durationMin: at.workMin,
      bayType: at.bayType,
      hours: hours ? { opensAt: hours.open.toISOString(), closesAt: hours.close.toISOString() } : null,
      starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
    };
  }

  // the new Bay time is claimed and the old one given up in one transaction
  async function reschedule(c: Ctx, acting: Acting, startAt: string) {
    const { row, start, end, record } = acting;
    const now = await clock.now();
    if (row.status !== "confirmed") return { refused: problem(c, 409, "booking-not-confirmed") };
    if (!acting.staff && (await cancelling(acting, now)).inside) return { refused: problem(c, 409, "past-cutoff") };
    const at = await timing(row, now);
    const slot = offeredStart(at, new Date(startAt));
    if (!slot) return { refused: problem(c, 422, "start-not-offered") };

    const timeRange = `[${slot.start.toISOString()},${slot.end.toISOString()})`;
    const conflict = await commitOrConflict(
      db,
      async (tx) => {
        const [free] = await at.schedule.withFreeBays(tx, [slot], at.bayType, undefined, row.id);
        if (!free) throw new Conflict("just-taken");
        const [moved] = await tx
          .update(booking)
          .set({ bayId: free.bay.id, timeRange, clashJobId: null })
          .where(and(eq(booking.id, row.id), eq(booking.status, "confirmed")))
          .returning({ id: booking.id });
        if (!moved) throw new Conflict("booking-not-confirmed");
        await tx.update(bayClaim).set({ bayId: free.bay.id, timeRange }).where(eq(bayClaim.bookingId, row.id));
        await record(
          {
            action: "booking.reschedule",
            targetType: "booking",
            targetId: row.id,
            before: { bayId: row.bayId, start: start.toISOString(), end: end.toISOString() },
            after: {
              bayId: free.bay.id,
              bayCode: free.bay.code,
              start: slot.start.toISOString(),
              end: slot.end.toISOString(),
            },
          },
          tx,
        );
        await sendBookingConfirmed(tx, outbox, row.id);
      },
      "just-taken",
    );
    if (conflict === "just-taken") {
      const later = await nextStarts(db, at.schedule, startsFrom(at, slot.start), slot.start, at.bayType, row.id);
      return { refused: problem(c, 409, conflict, { nextStarts: later }) };
    }
    if (conflict) return { refused: problem(c, 409, conflict) };
    return { moved: (await load(row.id))!, now };
  }

  // the Booking Terms it was made under decide the Deposit: refunded by its original method, or kept
  async function cancel(c: Ctx, acting: Acting) {
    const { row, record } = acting;
    const now = await clock.now();
    if (!isOpen(row, now)) return { refused: problem(c, 409, "booking-not-confirmed") };
    const { terms, inside } = await cancelling(acting, now);
    if (!acting.staff && inside) return { refused: problem(c, 409, "past-cutoff") };

    const conflict = await commitOrConflict(db, async (tx) => {
      const [locked] = await tx.select().from(booking).where(eq(booking.id, row.id)).for("update");
      if (!locked || !isOpen(locked, now)) throw new Conflict("booking-not-confirmed");
      const paid = await paidDeposits(tx, row.id);
      const depositOutcome = paid.length === 0 ? null : terms.keepsOnCancel(inside) ? "kept" : "refunded";
      await tx.update(booking).set({ status: "cancelled", depositOutcome }).where(eq(booking.id, row.id));
      await tx.delete(bayClaim).where(eq(bayClaim.bookingId, row.id));
      await tx
        .update(onlineCheckout)
        .set({ status: "expired" })
        .where(and(eq(onlineCheckout.bookingId, row.id), eq(onlineCheckout.status, "open")));
      if (depositOutcome === "refunded") {
        await refundDeposits(tx, record, row.id, now, {
          reason: "cancelled_terms",
          recordedByLoginId: acting.staff ? acting.actorId : null,
        });
      }
      await record(
        {
          action: "booking.cancel",
          targetType: "booking",
          targetId: row.id,
          before: { status: locked.status },
          after: { status: "cancelled", depositOutcome },
          reason: inside ? "inside_cutoff" : "before_cutoff",
        },
        tx,
      );
    });
    if (conflict) return { refused: problem(c, 409, conflict) };
    return { cancelled: (await load(row.id))!, now };
  }

  app.openapi(clubBookingRoute, async (c) => {
    const acting = await asMember(c, c.req.valid("param").id, "club.view");
    if ("refused" in acting) return acting.refused;
    return c.json(await memberView(acting, false, await clock.now()), 200);
  });

  app.openapi(clubRescheduleAvailabilityRoute, async (c) => {
    const acting = await asMember(c, c.req.valid("param").id, "booking.reschedule");
    if ("refused" in acting) return acting.refused;
    return c.json(await rescheduleStarts(acting, c.req.valid("query").date), 200);
  });

  app.openapi(clubBookingRescheduleRoute, async (c) => {
    const acting = await asMember(c, c.req.valid("param").id, "booking.reschedule");
    if ("refused" in acting) return acting.refused;
    const done = await reschedule(c, acting, c.req.valid("json").start);
    if ("refused" in done) return done.refused;
    return c.json(await memberView(done.moved, false, done.now), 200);
  });

  app.openapi(clubBookingCancelRoute, async (c) => {
    const acting = await asMember(c, c.req.valid("param").id, "booking.cancel");
    if ("refused" in acting) return acting.refused;
    const done = await cancel(c, acting);
    if ("refused" in done) return done.refused;
    return c.json(await memberView(done.cancelled, false, done.now), 200);
  });

  app.openapi(adminBookingRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, READ);
    if ("refused" in acting) return acting.refused;
    return c.json(await staffView(acting, await clock.now()), 200);
  });

  app.openapi(adminRescheduleAvailabilityRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, "booking.reschedule");
    if ("refused" in acting) return acting.refused;
    return c.json(await rescheduleStarts(acting, c.req.valid("query").date), 200);
  });

  app.openapi(adminBookingRescheduleRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, "booking.reschedule");
    if ("refused" in acting) return acting.refused;
    const done = await reschedule(c, acting, c.req.valid("json").start);
    if ("refused" in done) return done.refused;
    return c.json(await staffView(done.moved, done.now), 200);
  });

  app.openapi(adminBookingCancelRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, "booking.cancel");
    if ("refused" in acting) return acting.refused;
    const done = await cancel(c, acting);
    if ("refused" in done) return done.refused;
    return c.json(await staffView(done.cancelled, done.now), 200);
  });
}
