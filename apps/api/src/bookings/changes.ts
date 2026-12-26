import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, eq } from "drizzle-orm";
import {
  adminBookingCancelRoute,
  adminBookingDepositRoute,
  adminBookingRescheduleRoute,
  adminBookingRoute,
  adminCancelPreviewRoute,
  adminRescheduleAvailabilityRoute,
  clubBookingCancelRoute,
  clubBookingRescheduleRoute,
  clubBookingRoute,
  clubCancelPreviewRoute,
  clubRescheduleAvailabilityRoute,
} from "@wg/contract";
import type { LocalText, StaffDepositChoice } from "@wg/contract";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import { withContact } from "../branches/lookups.js";
import type { Db } from "../db/client.js";
import {
  bay,
  bayClaim,
  booking,
  bookingLine,
  bookingTermsVersion,
  branch,
  customer,
  job,
  onlineCheckout,
  payment,
  quotationLine,
  service,
  vehicle,
} from "../db/schema/index.js";
import type { Config } from "../config.js";
import { customerCard, vehicleCard } from "../customers.js";
import { actorAudit } from "../http/actor-audit.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { acceptQuotation } from "../quotations/accepted.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import { sendBookingNotice } from "../scheduling/notices.js";
import { bookingWork } from "../scheduling/work.js";
import { numberSettings } from "../settings.js";
import { discountPctFor, tierDiscountSen } from "../tier-discount.js";
import { MINUTE } from "../time.js";
import { loadBooking, moveBayTime } from "./bay-time.js";
import { mayCheckIn } from "./checks-in.js";
import type { FoundBooking } from "./bay-time.js";
import { sendBookingConfirmed, sendDepositLink } from "./confirmed.js";
import { paidDeposits, refundDeposits, takeCounterDeposit } from "./deposits.js";
import { expireOpenCheckout } from "./holds.js";
import { freeStarts, offeredStart, startsFrom } from "./request.js";
import type { TimedWork } from "./request.js";
import { loadBranch } from "./schedule.js";
import { nextStarts } from "./service.js";
import { bookingTerms } from "./terms.js";

type Ctx = Context<AppEnv>;
type Row = typeof booking.$inferSelect;
// the Customer on the Member App keeps to the cut-off; staff on the Admin Portal don't
type Acting = FoundBooking & {
  record: ActorAudit;
  mayChangeInsideCutoff: boolean;
  // null when the Customer cancels online
  refundRecordedBy: string | null;
};

// still waiting for its visit: confirmed, or held while its Deposit is paid
const isOpen = (row: Pick<Row, "status" | "holdExpiresAt">, now: Date) =>
  row.status === "confirmed" || (row.status === "tentative" && !!row.holdExpiresAt && row.holdExpiresAt > now);

// whoever may book for the Branch may read its Bookings
const STAFF_BOOKINGS: Permission = "booking.staffCreate";

// the cut-off from the Booking's Terms, and what a cancel now does with the Deposit
async function cancelOutcome(via: Pick<Db, "select">, { row, start }: FoundBooking, now: Date) {
  const terms = await bookingTerms(via, row.termsVersionId, now);
  const cutoffAt = terms.cutoffAt(start);
  const insideCutoff = now >= cutoffAt;
  const paidSen = (await paidDeposits(via, row.id)).reduce((sum, p) => sum + p.amountSen, 0);
  const keep = terms.keepsOnCancel(insideCutoff);
  const depositOutcome = paidSen === 0 ? null : keep ? ("kept" as const) : ("refunded" as const);
  return {
    cutoffHours: terms.cutoffHours,
    cutoffAt,
    insideCutoff,
    paidSen,
    depositOutcome,
    refundSen: depositOutcome === "refunded" ? paidSen : 0,
  };
}

type DepositChoice = z.infer<typeof StaffDepositChoice>;

export function bookingChangeRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // someone else's Booking looks the same as one that isn't there
  async function asMember(c: Ctx, id: string, permission: Permission) {
    const found = await loadBooking(db, id);
    if (!found || !can(c.get("member"), permission, { customerId: found.row.customerId }).ok) {
      return { refused: problem(c, 404, "not-found") };
    }
    const acting: Acting = {
      ...found,
      record: actorAudit(c, audit, found.row),
      mayChangeInsideCutoff: false,
      refundRecordedBy: null,
    };
    return acting;
  }

  // own Branch only, and never the actor's own linked Customer
  async function asStaff(c: Ctx, id: string, permission: Permission) {
    const found = await loadBooking(db, id);
    if (!found) return { refused: problem(c, 404, "not-found") };
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, permission, { branchId: found.row.branchId, customerId: found.row.customerId }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const acting: Acting = {
      ...found,
      record: actorAudit(c, audit, found.row),
      mayChangeInsideCutoff: true,
      refundRecordedBy: actor.id,
    };
    return acting;
  }

  async function memberView(found: FoundBooking, mayChangeInsideCutoff: boolean, now: Date) {
    const { row, start, end } = found;
    const [[place], [booked], lines, [checkout], [terms], outcome, [started], [holder]] = await Promise.all([
      db
        .select({ id: branch.id, code: branch.code, name: branch.name, phone: branch.phone })
        .from(branch)
        .where(eq(branch.id, row.branchId)),
      db.select(vehicleCard).from(vehicle).where(eq(vehicle.id, row.vehicleId)),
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
      cancelOutcome(db, found, now),
      db.select({ id: job.id, step: job.step }).from(job).where(eq(job.bookingId, row.id)),
      db.select({ tier: customer.tier }).from(customer).where(eq(customer.id, row.customerId)),
    ]);
    // a Quotation's price has no Tier discount taken off it
    const sum = (priced: typeof lines) => priced.reduce((total, l) => total + l.priceSen, 0);
    const discountable = sum(lines.filter((l) => l.serviceId !== null));
    const tierDiscountPct = discountable > 0 ? await discountPctFor(db, holder!.tier) : 0;
    const open = isOpen(row, now);
    const mayChange = mayChangeInsideCutoff || !outcome.insideCutoff;
    return {
      id: row.id,
      code: row.code,
      kind: row.kind,
      status: row.status,
      source: row.source,
      branch: withContact(place!),
      vehicle: booked!,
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
        paidSen: outcome.paidSen,
        outcome: row.depositOutcome,
        checkoutId: open && checkout ? checkout.id : null,
      },
      termsVersion: terms?.version ?? null,
      cutoff: { at: outcome.cutoffAt.toISOString(), hours: outcome.cutoffHours, passed: outcome.insideCutoff },
      canReschedule: row.status === "confirmed" && mayChange,
      canCancel: open && mayChange,
      estimate: {
        totalSen: sum(lines),
        tierDiscountPct,
        estimatedTotalSen: sum(lines) - tierDiscountSen(discountable, tierDiscountPct),
      },
      jobId: started?.id ?? null,
      jobStep: started?.step ?? null,
    };
  }

  // staff also see the Bay, the Customer's phone and the payments
  async function staffView(c: Ctx, found: FoundBooking, now: Date) {
    const { row } = found;
    const [base, [onBay], [booker], payments] = await Promise.all([
      memberView(found, true, now),
      db.select({ id: bay.id, code: bay.code, type: bay.type }).from(bay).where(eq(bay.id, row.bayId)),
      db.select(customerCard).from(customer).where(eq(customer.id, row.customerId)),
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
      customer: booker!,
      payments: payments.map((p) => ({ ...p, paidAt: p.paidAt.toISOString() })),
      canCheckIn: mayCheckIn(c.get("auth").actor, found.row, found.start, now),
    };
  }

  async function cancelPreview(acting: Acting) {
    const now = await clock.now();
    const outcome = await cancelOutcome(db, acting, now);
    return {
      cutoffAt: outcome.cutoffAt.toISOString(),
      insideCutoff: outcome.insideCutoff,
      canCancel: isOpen(acting.row, now) && (acting.mayChangeInsideCutoff || !outcome.insideCutoff),
      depositPaidSen: outcome.paidSen,
      depositOutcome: outcome.depositOutcome,
      refundSen: outcome.refundSen,
    };
  }

  // the Booking's work, timed by the Branch's calendar and the usual lead time
  async function bookedWork(row: Row, now: Date): Promise<TimedWork> {
    const [work, schedule, settings] = await Promise.all([
      bookingWork(db, row.id),
      loadBranch(db, row.branchId, now),
      numberSettings(db, ["booking.lead_minutes"]),
    ]);
    return { ...work, now, schedule, leadMs: settings["booking.lead_minutes"] * MINUTE };
  }

  async function rescheduleStarts(acting: Acting, date: string) {
    const work = await bookedWork(acting.row, await clock.now());
    return freeStarts(db, work, date, { movingBookingId: acting.row.id });
  }

  // the new Bay time is claimed and the old one given up in one transaction
  async function reschedule(c: Ctx, acting: Acting, startAt: string) {
    const { row, start, end, record } = acting;
    const now = await clock.now();
    if (row.status !== "confirmed") return { refused: problem(c, 409, "booking-not-confirmed") };
    if (!acting.mayChangeInsideCutoff && (await cancelOutcome(db, acting, now)).insideCutoff) {
      return { refused: problem(c, 409, "past-cutoff") };
    }
    const work = await bookedWork(row, now);
    const slot = offeredStart(work, new Date(startAt));
    if (!slot) return { refused: problem(c, 422, "start-not-offered") };
    const moving = { movingBookingId: row.id };

    const conflict = await commitOrConflict(
      db,
      async (tx) => {
        const [free] = await work.schedule.withFreeBays(tx, [slot], work.bayType, moving);
        if (!free) throw new Conflict("just-taken");
        if (!(await moveBayTime(tx, row.id, { bayId: free.bay.id, slot }, ["confirmed"]))) {
          throw new Conflict("booking-not-confirmed");
        }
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
        await sendBookingNotice(tx, outbox, row.id, "rescheduled");
      },
      "just-taken",
    );
    if (conflict === "just-taken") {
      const later = await nextStarts(db, work.schedule, startsFrom(work, slot.start), slot.start, work.bayType, moving);
      return { refused: problem(c, 409, conflict, { nextStarts: later }) };
    }
    if (conflict) return { refused: problem(c, 409, conflict) };
    return { moved: (await loadBooking(db, row.id))!, now };
  }

  // the Booking Terms it was made under decide the Deposit: refunded by its original method, or kept
  async function cancel(c: Ctx, acting: Acting) {
    const { row, record } = acting;
    const now = await clock.now();
    const conflict = await commitOrConflict(db, async (tx) => {
      const locked = await loadBooking(tx, row.id, { lock: true });
      if (!locked || !isOpen(locked.row, now)) throw new Conflict("booking-not-confirmed");
      const { insideCutoff, depositOutcome } = await cancelOutcome(tx, locked, now);
      if (insideCutoff && !acting.mayChangeInsideCutoff) throw new Conflict("past-cutoff");
      await tx.update(booking).set({ status: "cancelled", depositOutcome }).where(eq(booking.id, row.id));
      await tx.delete(bayClaim).where(eq(bayClaim.bookingId, row.id));
      await expireOpenCheckout(tx, row.id);
      if (depositOutcome === "refunded") {
        await refundDeposits(tx, record, row.id, now, {
          reason: "cancelled_terms",
          recordedByLoginId: acting.refundRecordedBy,
        });
      }
      await record(
        {
          action: "booking.cancel",
          targetType: "booking",
          targetId: row.id,
          before: { status: locked.row.status },
          after: { status: "cancelled", depositOutcome },
          reason: insideCutoff ? "inside_cutoff" : "before_cutoff",
        },
        tx,
      );
    });
    if (conflict) return { refused: problem(c, 409, conflict) };
    return { cancelled: (await loadBooking(db, row.id))!, now };
  }

  // a held Booking's Deposit: the payment link again, or taken at the counter, which confirms it
  async function settleHeld(c: Ctx, acting: Acting, choice: DepositChoice) {
    const { row, record } = acting;
    const now = await clock.now();
    const conflict = await commitOrConflict(db, async (tx) => {
      const locked = await loadBooking(tx, row.id, { lock: true });
      const holdEnds = locked?.row.status === "tentative" ? locked.row.holdExpiresAt : null;
      if (!holdEnds || holdEnds <= now) throw new Conflict("booking-not-held");
      if (choice.via === "link") {
        const [checkout] = await tx
          .select({ id: onlineCheckout.id })
          .from(onlineCheckout)
          .where(and(eq(onlineCheckout.bookingId, row.id), eq(onlineCheckout.status, "open")));
        if (!checkout) throw new Conflict("booking-not-held");
        await sendDepositLink(tx, outbox, row.id, {
          link: `${config.origins.club}/pay/${checkout.id}`,
          amountSen: row.depositRequiredSen,
          minutes: Math.ceil((holdEnds.getTime() - now.getTime()) / MINUTE),
        });
        await record(
          {
            action: "booking.deposit_link_sent",
            targetType: "booking",
            targetId: row.id,
            after: { checkoutId: checkout.id },
          },
          tx,
        );
        return;
      }
      await tx.update(booking).set({ status: "confirmed" }).where(eq(booking.id, row.id));
      await expireOpenCheckout(tx, row.id);
      await takeCounterDeposit(tx, record, {
        booking: row,
        method: choice.method,
        amountSen: row.depositRequiredSen,
        recordedByLoginId: c.get("auth").login.id,
        paidAt: now,
      });
      await record(
        {
          action: "booking.confirm",
          targetType: "booking",
          targetId: row.id,
          before: { status: "tentative" },
          after: { status: "confirmed" },
        },
        tx,
      );
      if (row.quotationId) await acceptQuotation(tx, row.quotationId, record);
      await sendBookingConfirmed(tx, outbox, row.id);
    });
    if (conflict) return { refused: problem(c, 409, conflict) };
    return { settled: (await loadBooking(db, row.id))!, now };
  }

  app.openapi(clubBookingRoute, async (c) => {
    const acting = await asMember(c, c.req.valid("param").id, "club.view");
    if ("refused" in acting) return acting.refused;
    return c.json(await memberView(acting, false, await clock.now()), 200);
  });

  app.openapi(clubCancelPreviewRoute, async (c) => {
    const acting = await asMember(c, c.req.valid("param").id, "booking.cancel");
    if ("refused" in acting) return acting.refused;
    return c.json(await cancelPreview(acting), 200);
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
    const acting = await asStaff(c, c.req.valid("param").id, STAFF_BOOKINGS);
    if ("refused" in acting) return acting.refused;
    return c.json(await staffView(c, acting, await clock.now()), 200);
  });

  app.openapi(adminCancelPreviewRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, "booking.cancel");
    if ("refused" in acting) return acting.refused;
    return c.json(await cancelPreview(acting), 200);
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
    return c.json(await staffView(c, done.moved, done.now), 200);
  });

  app.openapi(adminBookingDepositRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, STAFF_BOOKINGS);
    if ("refused" in acting) return acting.refused;
    const done = await settleHeld(c, acting, c.req.valid("json"));
    if ("refused" in done) return done.refused;
    return c.json(await staffView(c, done.settled, done.now), 200);
  });

  app.openapi(adminBookingCancelRoute, async (c) => {
    const acting = await asStaff(c, c.req.valid("param").id, "booking.cancel");
    if ("refused" in acting) return acting.refused;
    const done = await cancel(c, acting);
    if ("refused" in done) return done.refused;
    return c.json(await staffView(c, done.cancelled, done.now), 200);
  });
}
